const mockSend = jest.fn();
const mockCallerFilters = jest.fn();
jest.mock('../../lambda/utils/request', () => ({
  ...jest.requireActual('../../lambda/utils/request'),
  callerRetrievalFiltersByKnowledgeBase: (...args: unknown[]) =>
    mockCallerFilters(...args),
}));
jest.mock('../../lambda/utils/bedrockClient', () => ({
  initBedrockAgentRuntimeClient: async () => ({
    send: (...args: unknown[]) => mockSend(...args),
  }),
}));

process.env.MODEL_REGION = 'ap-northeast-1';
process.env.KNOWLEDGE_BASE_ID = 'KB1';

import {
  MAX_PASSAGE_CHARS,
  handler,
} from '../../lambda/searchDocumentsForAgent';

const sent = () => mockSend.mock.calls[0][0].input;
const department = { equals: { key: 'department', value: 'sales' } };
const teamOnly = { equals: { key: 'team', value: 'blue' } };

beforeEach(() => {
  mockSend.mockReset();
  mockCallerFilters.mockReset();
  // The caller's filters in each knowledge base
  mockCallerFilters.mockResolvedValue((key: string) =>
    key === 'team' ? [teamOnly] : [department]
  );
  mockSend.mockResolvedValue({
    retrievalResults: [
      {
        content: { text: 'x'.repeat(MAX_PASSAGE_CHARS + 100) },
        location: { s3Location: { uri: 's3://bucket/docs/expense rules.pdf' } },
        metadata: {
          title: 'Expense rules',
          'x-amz-bedrock-kb-document-page-number': 3,
        },
        score: 0.8,
      },
    ],
  });
});

describe('search of Agent Builder agents (#1870)', () => {
  test("searches with the caller's filters, from the token", async () => {
    const res = await handler({ idToken: 'token', query: ' expenses ' });
    expect(mockCallerFilters).toHaveBeenCalledWith('token');
    expect(sent().retrievalQuery).toEqual({ text: 'expenses' });
    expect(sent().retrievalConfiguration.vectorSearchConfiguration).toEqual(
      expect.objectContaining({ numberOfResults: 5, filter: department })
    );
    expect(res).toEqual({
      results: [
        {
          title: 'Expense rules',
          url: `https://s3.ap-northeast-1.amazonaws.com/bucket/docs/${encodeURIComponent('expense rules.pdf')}#page=3`,
          text: 'x'.repeat(MAX_PASSAGE_CHARS),
          score: 0.8,
        },
      ],
    });
  });

  test('searches a managed knowledge base with its own settings (#1807)', async () => {
    process.env.KNOWLEDGE_BASE_MANAGED = 'true';
    process.env.KNOWLEDGE_BASE_HYBRID_SEARCH = 'false';
    try {
      await handler({ idToken: 'token', query: 'expenses' });
      expect(sent().retrievalConfiguration).toEqual({
        managedSearchConfiguration: { numberOfResults: 5, filter: department },
      });
    } finally {
      delete process.env.KNOWLEDGE_BASE_MANAGED;
      delete process.env.KNOWLEDGE_BASE_HYBRID_SEARCH;
    }
  });

  test('searches nothing without a verified token', async () => {
    mockCallerFilters.mockResolvedValue(null);
    expect(await handler({ idToken: 'forged', query: 'q' })).toEqual({
      error: 'Unauthorized',
    });
    expect(mockSend).not.toHaveBeenCalled();
  });

  test('needs a query', async () => {
    expect(await handler({ idToken: 'token', query: '  ' })).toEqual({
      error: 'query is required',
    });
    expect(mockCallerFilters).not.toHaveBeenCalled();
  });

  test.each([
    [0, 1],
    [50, 10],
    [3.7, 3],
  ])('asks for %p results as %p', async (asked, expected) => {
    await handler({ idToken: 'token', query: 'q', numberOfResults: asked });
    expect(
      sent().retrievalConfiguration.vectorSearchConfiguration.numberOfResults
    ).toBe(expected);
  });
});

describe('search of several knowledge bases', () => {
  beforeEach(() => {
    process.env.KNOWLEDGE_BASE_HYBRID_SEARCH = 'true';
    process.env.KNOWLEDGE_BASE_ADDITIONAL = JSON.stringify([
      {
        key: 'laws',
        label: 'Laws',
        description: 'l',
        knowledgeBaseId: 'KBLAW',
        storageType: 'managed',
      },
      {
        key: 'team',
        label: 'Team',
        description: 't',
        knowledgeBaseId: 'KBT',
        storageType: 's3vectors',
      },
    ]);
    // Two passages each; the scores of the knowledge bases differ widely
    mockSend.mockImplementation(
      async (command: { input: { knowledgeBaseId: string } }) => {
        const id = command.input.knowledgeBaseId;
        return {
          retrievalResults: [1, 2].map((rank) => ({
            content: { text: `${id} ${rank}` },
            location: { s3Location: { uri: `s3://bucket/docs/${rank}.pdf` } },
            score: (id === 'KBT' ? 0.9 : 0.3) - rank / 100,
          })),
        };
      }
    );
  });
  afterEach(() => {
    delete process.env.KNOWLEDGE_BASE_ADDITIONAL;
    delete process.env.KNOWLEDGE_BASE_HYBRID_SEARCH;
  });

  const inputs = () => mockSend.mock.calls.map(([c]) => c.input);
  const configOf = (knowledgeBaseId: string) =>
    inputs().find((i) => i.knowledgeBaseId === knowledgeBaseId)
      .retrievalConfiguration;

  test('searches each named one with its own filters and storage type, in turns, with labels', async () => {
    const res = await handler({
      idToken: 'token',
      query: 'q',
      numberOfResults: 3,
      knowledgeBaseKeys: ['default', 'laws', 'team'],
    });
    expect(inputs().map((i) => i.knowledgeBaseId)).toEqual([
      'KB1',
      'KBLAW',
      'KBT',
    ]);
    for (const input of inputs()) {
      expect(input.retrievalQuery).toEqual({ text: 'q' });
    }
    // The primary one is OpenSearch (hybrid), laws managed, team S3 Vectors
    expect(configOf('KB1')).toEqual({
      vectorSearchConfiguration: expect.objectContaining({
        numberOfResults: 3,
        overrideSearchType: 'HYBRID',
        filter: department,
      }),
    });
    expect(configOf('KBLAW')).toEqual({
      managedSearchConfiguration: { numberOfResults: 3, filter: department },
    });
    expect(configOf('KBT').vectorSearchConfiguration).toEqual(
      expect.objectContaining({ numberOfResults: 3, filter: teamOnly })
    );
    expect(configOf('KBT').vectorSearchConfiguration.overrideSearchType).toBe(
      undefined
    );
    // Retrieve only: nothing is reranked
    expect(mockSend).toHaveBeenCalledTimes(3);
    // The best of each in turns, not by score, cut to the number asked for
    expect(
      'results' in res && res.results.map((r) => [r.knowledgeBase, r.text])
    ).toEqual([
      ['Default', 'KB1 1'],
      ['Laws', 'KBLAW 1'],
      ['Team', 'KBT 1'],
    ]);
  });

  test('does not search one whose storage type refuses an operator of the caller filters', async () => {
    const prefix = { startsWith: { key: 'department', value: 'sal' } };
    mockCallerFilters.mockResolvedValue(() => [prefix]);
    const res = await handler({
      idToken: 'token',
      query: 'q',
      knowledgeBaseKeys: ['default', 'laws', 'team'],
    });
    // Laws is managed and team S3 Vectors: neither takes startsWith
    expect(inputs().map((i) => i.knowledgeBaseId)).toEqual(['KB1']);
    expect(configOf('KB1').vectorSearchConfiguration.filter).toEqual(prefix);
    expect('results' in res && res.results.map((r) => r.knowledgeBase)).toEqual(
      ['Default', 'Default']
    );
  });

  test('without keys, searches the primary one, labelled', async () => {
    const res = await handler({ idToken: 'token', query: 'q' });
    expect(inputs().map((i) => i.knowledgeBaseId)).toEqual(['KB1']);
    expect('results' in res && res.results[0].knowledgeBase).toBe('Default');
  });

  test('refuses unknown keys', async () => {
    expect(
      await handler({
        idToken: 'token',
        query: 'q',
        knowledgeBaseKeys: ['laws', 'nope'],
      })
    ).toEqual({ error: 'Unknown knowledge bases: nope' });
    expect(mockSend).not.toHaveBeenCalled();
  });
});
