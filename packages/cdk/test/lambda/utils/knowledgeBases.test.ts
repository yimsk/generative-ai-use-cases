// Search across the knowledge bases of a deployment: the primary one and
// those in ragKnowledgeBaseAdditional

const mockSend = jest.fn();
jest.mock('../../../lambda/utils/bedrockClient', () => ({
  initBedrockAgentRuntimeClient: async () => ({
    send: (...args: unknown[]) => mockSend(...args),
  }),
}));

const LAWS = {
  key: 'laws',
  label: 'Laws',
  description: 'laws',
  knowledgeBaseId: 'KBLAW',
  storageType: 's3vectors',
};
const HR = {
  key: 'hr',
  label: 'HR',
  description: 'hr',
  knowledgeBaseId: 'KBHR',
  storageType: 's3vectors',
};
const TEAM = {
  key: 'team',
  label: 'Team',
  description: 'team',
  knowledgeBaseId: 'KBTEAM',
  storageType: 'managed',
};
const configure = (entries: object[]) => {
  process.env.KNOWLEDGE_BASE_ADDITIONAL = JSON.stringify(entries);
};

process.env.MODEL_REGION = 'ap-northeast-1';
process.env.KNOWLEDGE_BASE_ID = 'KBPRIMARY';
process.env.KNOWLEDGE_BASE_STORAGE_TYPE = 'opensearch';
configure([LAWS, TEAM]);

import {
  configuredKnowledgeBases,
  retrieveFromKnowledgeBases,
  selectKnowledgeBases,
} from '../../../lambda/utils/knowledgeBases';

const filter = { equals: { key: 'department', value: 'sales' } };

const passage = (text: string, score: number) => ({
  content: { text },
  location: { s3Location: { uri: `s3://bucket/docs/${text}.pdf` } },
  score,
});

// Each knowledge base answers with its own passages, best first. Their
// scores are on different scales.
const scores: Record<string, number[]> = {
  KBPRIMARY: [0.5, 0.45],
  KBLAW: [0.9, 0.8, 0.7],
  KBTEAM: [0.02],
};

beforeEach(() => {
  configure([LAWS, TEAM]);
  mockSend.mockReset();
  mockSend.mockImplementation(
    async (command: { input: Record<string, unknown> }) => {
      const { knowledgeBaseId, retrievalQuery } = command.input as {
        knowledgeBaseId?: string;
        retrievalQuery?: { text: string };
      };
      if (knowledgeBaseId) {
        // A second query finds the best passage again, and one more
        const suffix = retrievalQuery?.text === 'second' ? ['0', 'b'] : null;
        return {
          retrievalResults: suffix
            ? suffix.map((s) => passage(`${knowledgeBaseId}-${s}`, 0.1))
            : scores[knowledgeBaseId].map((score, i) =>
                passage(`${knowledgeBaseId}-${i}`, score)
              ),
        };
      }
      // Rerank: the reverse of the order given
      const { sources } = command.input as { sources: unknown[] };
      return {
        results: sources
          .map((_, index) => ({ index, relevanceScore: index / 10 }))
          .reverse(),
      };
    }
  );
});

const texts = (passages: { content?: { text?: string } }[]) =>
  passages.map((p) => p.content?.text);

describe('knowledge bases of the deployment', () => {
  test('the primary one comes first, keyed default', () => {
    expect(configuredKnowledgeBases().map((kb) => kb.key)).toEqual([
      'default',
      'laws',
      'team',
    ]);
  });

  test('no selection is the primary one; unknown keys are dropped', () => {
    expect(selectKnowledgeBases(undefined).map((kb) => kb.key)).toEqual([
      'default',
    ]);
    expect(selectKnowledgeBases(['team', 'nope']).map((kb) => kb.key)).toEqual([
      'team',
    ]);
    expect(selectKnowledgeBases(['nope']).map((kb) => kb.key)).toEqual([
      'default',
    ]);
  });

  test('a saved key names the same knowledge base when entries are reordered or removed', () => {
    const idsOf = (keys: string[]) =>
      selectKnowledgeBases(keys).map((kb) => kb.knowledgeBaseId);
    configure([LAWS, HR, TEAM]);
    const before = idsOf(['team', 'laws']);
    configure([TEAM, HR, LAWS]);
    expect(idsOf(['team', 'laws']).sort()).toEqual([...before].sort());
    configure([LAWS, TEAM]);
    expect(idsOf(['team', 'laws']).sort()).toEqual([...before].sort());
    expect(before.sort()).toEqual(['KBLAW', 'KBTEAM']);
  });
});

describe('retrieval from several knowledge bases', () => {
  const options = {
    queries: ['expenses'],
    numberOfResults: 5,
    maxResults: 4,
    filterOf: () => filter,
    region: 'ap-northeast-1',
  };
  const retrieves = () =>
    mockSend.mock.calls
      .map(([c]) => c.input)
      .filter((input) => input.knowledgeBaseId);

  test('retrieves from each in the way of its storage type, with its filter', async () => {
    const teamFilter = { equals: { key: 'team', value: 'blue' } };
    await retrieveFromKnowledgeBases(configuredKnowledgeBases(), {
      ...options,
      filterOf: (kb) => (kb.key === 'team' ? teamFilter : filter),
    });
    const byId = Object.fromEntries(
      retrieves().map((input) => [input.knowledgeBaseId, input])
    );
    expect(Object.keys(byId)).toEqual(['KBPRIMARY', 'KBLAW', 'KBTEAM']);
    expect(byId.KBPRIMARY.retrievalConfiguration).toEqual({
      vectorSearchConfiguration: expect.objectContaining({
        overrideSearchType: 'HYBRID',
        filter,
      }),
    });
    expect(
      byId.KBLAW.retrievalConfiguration.vectorSearchConfiguration
        .overrideSearchType
    ).toBeUndefined();
    expect(byId.KBTEAM.retrievalConfiguration).toEqual({
      managedSearchConfiguration: { numberOfResults: 5, filter: teamFilter },
    });
  });

  test('without a reranking model, takes the best of each in turns, not by score', async () => {
    const res = await retrieveFromKnowledgeBases(
      configuredKnowledgeBases(),
      options
    );
    expect(mockSend).toHaveBeenCalledTimes(3);
    expect(texts(res)).toEqual([
      'KBPRIMARY-0',
      'KBLAW-0',
      'KBTEAM-0',
      'KBPRIMARY-1',
    ]);
    expect(res.map((p) => p.knowledgeBase.key)).toEqual([
      'default',
      'laws',
      'team',
      'default',
    ]);
  });

  test('searches with each query, and keeps a passage found twice once', async () => {
    const res = await retrieveFromKnowledgeBases(
      selectKnowledgeBases(['laws']),
      { ...options, queries: ['expenses', 'second'], maxResults: 10 }
    );
    expect(retrieves().map((input) => input.retrievalQuery.text)).toEqual([
      'expenses',
      'second',
    ]);
    expect(texts(res)).toEqual(['KBLAW-0', 'KBLAW-1', 'KBLAW-b', 'KBLAW-2']);
  });

  test('reranks the merged passages with the reranking model', async () => {
    const res = await retrieveFromKnowledgeBases(configuredKnowledgeBases(), {
      ...options,
      maxResults: 3,
      rerankingModelArn: 'arn:rerank',
      rerankQuery: 'standalone expenses',
    });

    const rerank = mockSend.mock.calls[3][0].input;
    expect(rerank.queries).toEqual([
      { type: 'TEXT', textQuery: { text: 'standalone expenses' } },
    ]);
    expect(rerank.sources).toHaveLength(6);
    expect(rerank.rerankingConfiguration.bedrockRerankingConfiguration).toEqual(
      { numberOfResults: 3, modelConfiguration: { modelArn: 'arn:rerank' } }
    );
    // In the reranked order (the reverse of the retrieved one)
    expect(texts(res)).toEqual(['KBTEAM-0', 'KBLAW-2', 'KBLAW-1']);
  });
});
