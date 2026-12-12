// Search across the knowledge bases of a deployment: the primary one and
// those in ragKnowledgeBaseAdditional

const mockSend = jest.fn();
jest.mock('../../../lambda/utils/bedrockClient', () => ({
  initBedrockAgentRuntimeClient: async () => ({
    send: (...args: unknown[]) => mockSend(...args),
  }),
}));

process.env.MODEL_REGION = 'ap-northeast-1';
process.env.KNOWLEDGE_BASE_ID = 'KBPRIMARY';
process.env.KNOWLEDGE_BASE_ADDITIONAL = JSON.stringify([
  { key: 'kb1', label: 'Laws', description: 'laws', knowledgeBaseId: 'KBLAW' },
  { key: 'kb2', label: 'Team', description: 'team', knowledgeBaseId: 'KBTEAM' },
]);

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

// Each knowledge base answers with its own passages
const scores: Record<string, number[]> = {
  KBPRIMARY: [0.5],
  KBLAW: [0.9, 0.2],
  KBTEAM: [0.7],
};

beforeEach(() => {
  mockSend.mockReset();
  mockSend.mockImplementation(
    async (command: { input: Record<string, unknown> }) => {
      const { knowledgeBaseId } = command.input as { knowledgeBaseId?: string };
      if (knowledgeBaseId) {
        return {
          retrievalResults: scores[knowledgeBaseId].map((score, i) =>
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
      'kb1',
      'kb2',
    ]);
  });

  test('no selection is the primary one; unknown keys are dropped', () => {
    expect(selectKnowledgeBases(undefined).map((kb) => kb.key)).toEqual([
      'default',
    ]);
    expect(selectKnowledgeBases(['kb2', 'nope']).map((kb) => kb.key)).toEqual([
      'kb2',
    ]);
    expect(selectKnowledgeBases(['nope']).map((kb) => kb.key)).toEqual([
      'default',
    ]);
  });
});

describe('retrieval from several knowledge bases', () => {
  const options = {
    query: 'expenses',
    numberOfResults: 5,
    maxResults: 3,
    filter,
    region: 'ap-northeast-1',
  };

  test('retrieves from each with the same filter, merged by score', async () => {
    const res = await retrieveFromKnowledgeBases(
      configuredKnowledgeBases(),
      options
    );

    const retrieves = mockSend.mock.calls.map(([c]) => c.input);
    expect(retrieves.map((input) => input.knowledgeBaseId)).toEqual([
      'KBPRIMARY',
      'KBLAW',
      'KBTEAM',
    ]);
    for (const input of retrieves) {
      expect(input.retrievalQuery).toEqual({ text: 'expenses' });
      expect(input.retrievalConfiguration.vectorSearchConfiguration).toEqual(
        expect.objectContaining({ numberOfResults: 5, filter })
      );
    }
    // Ordered by score and cut to maxResults, each with its knowledge base
    expect(texts(res)).toEqual(['KBLAW-0', 'KBTEAM-0', 'KBPRIMARY-0']);
    expect(res.map((p) => p.knowledgeBase)).toEqual([
      { key: 'kb1', label: 'Laws' },
      { key: 'kb2', label: 'Team' },
      { key: 'default', label: 'Default' },
    ]);
  });

  test('reranks the merged passages with the reranking model', async () => {
    const res = await retrieveFromKnowledgeBases(configuredKnowledgeBases(), {
      ...options,
      rerankingModelArn: 'arn:rerank',
    });

    const rerank = mockSend.mock.calls[3][0].input;
    expect(rerank.queries).toEqual([
      { type: 'TEXT', textQuery: { text: 'expenses' } },
    ]);
    expect(rerank.sources).toHaveLength(4);
    expect(rerank.rerankingConfiguration.bedrockRerankingConfiguration).toEqual(
      { numberOfResults: 3, modelConfiguration: { modelArn: 'arn:rerank' } }
    );
    // In the reranked order (the reverse of the retrieved one)
    expect(texts(res)).toEqual(['KBTEAM-0', 'KBLAW-1', 'KBLAW-0']);
  });

  test('without a reranking model, nothing is reranked', async () => {
    await retrieveFromKnowledgeBases(configuredKnowledgeBases(), options);
    expect(mockSend).toHaveBeenCalledTimes(3);
  });
});
