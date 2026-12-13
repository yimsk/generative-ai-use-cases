import {
  ApiInterface,
  ExtraData,
  Model,
  UnrecordedMessage,
} from 'generative-ai-use-cases';

// The RAG chat with additional knowledge bases (ragKnowledgeBaseAdditional):
// the user picks which ones to search.

process.env.KNOWLEDGE_BASE_ID = 'KBPRIMARY';
process.env.KNOWLEDGE_BASE_STORAGE_TYPE = 's3vectors';
const LAWS = {
  key: 'laws',
  label: 'Laws',
  description: 'laws',
  knowledgeBaseId: 'KBLAW',
  storageType: 's3vectors',
};
const TEAM = {
  key: 'team',
  label: 'Team',
  description: 'team',
  knowledgeBaseId: 'KBTEAM',
  storageType: 'opensearch',
};
const MANAGED = {
  key: 'guide',
  label: 'Guide',
  description: 'guide',
  knowledgeBaseId: 'KBGUIDE',
  storageType: 'managed',
};
// OpenSearch, with the global filters
const WIKI = {
  key: 'wiki',
  label: 'Wiki',
  description: 'wiki',
  knowledgeBaseId: 'KBWIKI',
  storageType: 'opensearch',
};
process.env.KNOWLEDGE_BASE_ADDITIONAL = JSON.stringify([
  LAWS,
  TEAM,
  MANAGED,
  WIKI,
]);
process.env.MODEL_REGION = 'ap-northeast-1';

// The filters of the deployment: global ones, and team's own instead
const categoryFilter = { equals: { key: 'category', value: 'rules' } };
const yearFilter = { greaterThan: { key: 'year', value: 2020 } };
const tenantFilter = { equals: { key: 'tenant', value: 'blue' } };
// The global hidden filters, which a test may add to
const mockHiddenFilters: unknown[] = [];
jest.mock('../../../../common/src/custom/rag-knowledge-base', () => ({
  getDynamicFilters: () => [],
  implicitFilters: [],
  hiddenStaticExplicitFilters: mockHiddenFilters,
  userDefinedExplicitFilters: [
    { key: 'category', type: 'STRING', description: 'Category' },
  ],
  perKnowledgeBaseFilters: {
    team: {
      hiddenStaticExplicitFilters: [
        { equals: { key: 'tenant', value: 'blue' } },
      ],
      userDefinedExplicitFilters: [
        { key: 'year', type: 'NUMBER', description: 'Year' },
      ],
    },
  },
}));

type Command = {
  constructor: { name: string };
  input: { knowledgeBaseId: string };
};
// Every command sent to the agent runtime
const mockSend = jest.fn();
const sent = () => mockSend.mock.calls.map(([command]) => command);
const retrieves = () =>
  sent().filter((c) => c.constructor.name === 'RetrieveCommand');

// Each knowledge base finds two passages; the scores of the primary one are
// far higher than those of the others
const retrieved = (knowledgeBaseId: string) => ({
  retrievalResults: [1, 2].map((rank) => ({
    content: { text: `passage ${rank} of ${knowledgeBaseId}` },
    location: {
      s3Location: { uri: `s3://bucket/docs/${knowledgeBaseId}-${rank}.pdf` },
    },
    score: (knowledgeBaseId === 'KBPRIMARY' ? 0.9 : 0.1) - rank / 100,
  })),
});

jest.mock('../../../lambda/utils/bedrockClient', () => ({
  initBedrockAgentRuntimeClient: async () => ({
    send: async (command: Command) => {
      mockSend(command);
      const name = command.constructor.name;
      if (name === 'RetrieveCommand') {
        return retrieved(command.input.knowledgeBaseId);
      }
      if (name === 'RetrieveAndGenerateStreamCommand') {
        return {
          stream: (async function* () {
            yield { output: { text: 'The rule is X.' } };
            yield {
              citation: {
                generatedResponsePart: {
                  textResponsePart: { span: { start: 0, end: 13 } },
                },
                retrievedReferences: [
                  {
                    content: { text: 'X' },
                    location: {
                      s3Location: { uri: 's3://bucket/docs/law.pdf' },
                    },
                  },
                ],
              },
            };
          })(),
        };
      }
      // AgenticRetrieveStream
      return {
        stream: (async function* () {
          yield {
            result: {
              results: [
                {
                  content: { text: 'X' },
                  metadata: {
                    _source_uri:
                      'https://bucket.s3.ap-northeast-1.amazonaws.com/docs/guide.pdf',
                  },
                  sourceRetriever: { identifier: 'KBGUIDE' },
                },
              ],
              generatedResponse: {
                answer: 'The rule is X.',
                citations: [{ endIndex: 14, references: [{ resultIndex: 0 }] }],
              },
            },
          };
        })(),
      };
    },
  }),
}));

// The model: writes the search queries when asked, and the answer in chunks
// that split a citation
const converseCalls: { model: Model; messages: UnrecordedMessage[] }[] = [];
const mockInvoke = jest.fn();
jest.mock('../../../lambda/utils/bedrockApi', () => ({
  __esModule: true,
  default: {
    invoke: (...args: unknown[]) => mockInvoke(...args),
    invokeStream: async function* (
      model: Model,
      messages: UnrecordedMessage[]
    ) {
      converseCalls.push({ model, messages });
      yield JSON.stringify({ text: 'Laws say Y.[' }) + '\n';
      yield JSON.stringify({ text: '^1] Default says X.[^0][^1]' }) + '\n';
      yield JSON.stringify({ text: '', stopReason: 'end_turn' }) + '\n';
    },
  },
}));

jest.mock('../../../lambda/utils/auth', () => ({
  verifyToken: async () => ({ sub: 'user' }),
}));

const model: Model = { type: 'bedrockKb', modelId: 'anthropic.claude' };

const json = (name: string, data: unknown): ExtraData => ({
  type: 'json',
  name,
  source: {
    type: 'json',
    mediaType: 'application/json',
    data: JSON.stringify(data),
  },
});
const selecting = (keys: string[]): UnrecordedMessage['extraData'] => [
  json('knowledgeBases', keys),
];

const ask = async (api: ApiInterface, messages: UnrecordedMessage[]) => {
  const chunks: { text: string; stopReason?: string }[] = [];
  for await (const chunk of api.invokeStream(model, messages, 'id', 'token')) {
    chunks.push(JSON.parse(chunk));
  }
  return chunks;
};
const textOf = (chunks: { text: string }[]) =>
  chunks.map((c) => c.text).join('');

let bedrockKbApi: ApiInterface;
beforeAll(async () => {
  bedrockKbApi = (await import('../../../lambda/utils/bedrockKbApi')).default;
});
beforeEach(() => {
  mockSend.mockReset();
  mockInvoke.mockReset();
  converseCalls.length = 0;
  mockHiddenFilters.length = 0;
  delete process.env.QUERY_DECOMPOSITION_ENABLED;
});

describe('RAG chat with several knowledge bases', () => {
  test('one knowledge base answers through RetrieveAndGenerate, with its label', async () => {
    const chunks = await ask(bedrockKbApi, [
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: selecting(['laws']),
      },
    ]);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].constructor.name).toBe('RetrieveAndGenerateStreamCommand');
    expect(
      sent()[0].input.retrieveAndGenerateConfiguration
        .knowledgeBaseConfiguration.knowledgeBaseId
    ).toBe('KBLAW');
    expect(textOf(chunks)).toContain('[^0]: [Laws: law]');
  });

  test('no selection is the primary knowledge base', async () => {
    await ask(bedrockKbApi, [{ role: 'user', content: 'What is the rule?' }]);
    expect(
      sent()[0].input.retrieveAndGenerateConfiguration
        .knowledgeBaseConfiguration.knowledgeBaseId
    ).toBe('KBPRIMARY');
  });

  test('the first question is searched as it is, in each, and the model answers with labelled footnotes', async () => {
    const chunks = await ask(bedrockKbApi, [
      { role: 'system', content: 'Answer from the documents.' },
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: selecting(['default', 'laws']),
      },
    ]);

    // No model call to rewrite the first question
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(sent().map((c) => c.constructor.name)).toEqual([
      'RetrieveCommand',
      'RetrieveCommand',
    ]);
    expect(retrieves().map((c) => c.input.knowledgeBaseId)).toEqual([
      'KBPRIMARY',
      'KBLAW',
    ]);
    for (const command of retrieves()) {
      expect(command.input.retrievalQuery).toEqual({
        text: 'What is the rule?',
      });
    }

    // The passages in turns from each knowledge base, not by score
    expect(converseCalls).toHaveLength(1);
    const [{ model: used, messages }] = converseCalls;
    expect(used.type).toBe('bedrock');
    expect(messages[0].role).toBe('system');
    const system = messages[0].content;
    expect(system).toContain('Answer from the documents.');
    const order = [
      'passage 1 of KBPRIMARY',
      'passage 1 of KBLAW',
      'passage 2 of KBPRIMARY',
      'passage 2 of KBLAW',
    ].map((text) => system.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    // Citations become footnotes by source, before the stop
    expect(textOf(chunks)).toBe(
      'Laws say Y.[^0] Default says X.[^1][^0]' +
        '\n[^0]: [Laws: KBLAW-1](https://s3.ap-northeast-1.amazonaws.com/bucket/docs/KBLAW-1.pdf)' +
        '\n[^1]: [Default: KBPRIMARY-1](https://s3.ap-northeast-1.amazonaws.com/bucket/docs/KBPRIMARY-1.pdf)'
    );
    expect(chunks[chunks.length - 1].stopReason).toBe('end_turn');
  });

  test('a follow-up question is rewritten with the conversation before the search', async () => {
    mockInvoke.mockResolvedValue(
      '{"query": "What is the deadline to apply for childcare leave?"}'
    );
    await ask(bedrockKbApi, [
      { role: 'user', content: 'How do I apply for childcare leave?' },
      {
        role: 'assistant',
        content: 'Send the form.[^0]\n[^0]: [old](https://example.com/old.pdf)',
      },
      {
        role: 'user',
        content: 'And the deadline?',
        extraData: selecting(['default', 'laws']),
      },
    ]);

    // The model is given the conversation, without the footnotes
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    const [, prompt] = mockInvoke.mock.calls[0] as [Model, UnrecordedMessage[]];
    const asked = prompt.map((m) => m.content).join('\n');
    expect(asked).toContain('How do I apply for childcare leave?');
    expect(asked).toContain('And the deadline?');
    expect(asked).not.toContain('old.pdf');

    expect(retrieves().map((c) => c.input.retrievalQuery.text)).toEqual([
      'What is the deadline to apply for childcare leave?',
      'What is the deadline to apply for childcare leave?',
    ]);
    // The answer is written for the conversation as it is
    expect(converseCalls[0].messages.slice(1)).toEqual([
      { role: 'user', content: 'How do I apply for childcare leave?' },
      { role: 'assistant', content: 'Send the form.' },
      { role: 'user', content: 'And the deadline?' },
    ]);
  });

  test('with query decomposition, each knowledge base is searched with each sub-query', async () => {
    process.env.QUERY_DECOMPOSITION_ENABLED = 'true';
    mockInvoke.mockResolvedValue(
      'Here: {"query": "Leave and pay rules", "subQueries": ["leave rules", "pay rules"]}'
    );
    await ask(bedrockKbApi, [
      {
        role: 'user',
        content: 'What are the leave and pay rules?',
        extraData: selecting(['default', 'laws']),
      },
    ]);
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(
      retrieves().map((c) => [
        c.input.knowledgeBaseId,
        c.input.retrievalQuery.text,
      ])
    ).toEqual(
      expect.arrayContaining([
        ['KBPRIMARY', 'leave rules'],
        ['KBPRIMARY', 'pay rules'],
        ['KBLAW', 'leave rules'],
        ['KBLAW', 'pay rules'],
      ])
    );
    expect(retrieves()).toHaveLength(4);
  });

  test('a reply the queries cannot be read from searches the last message', async () => {
    mockInvoke.mockResolvedValue('I cannot help with that.');
    await ask(bedrockKbApi, [
      { role: 'user', content: 'Before' },
      { role: 'assistant', content: 'Answer.' },
      {
        role: 'user',
        content: 'And now?',
        extraData: selecting(['default', 'laws']),
      },
    ]);
    expect(retrieves()[0].input.retrievalQuery).toEqual({ text: 'And now?' });
  });

  test('a model error while rewriting a follow-up question searches the last message', async () => {
    mockInvoke.mockRejectedValue(new Error('ThrottlingException'));
    const chunks = await ask(bedrockKbApi, [
      { role: 'user', content: 'Before' },
      { role: 'assistant', content: 'Answer.' },
      {
        role: 'user',
        content: 'And now?',
        extraData: selecting(['default', 'laws']),
      },
    ]);
    expect(retrieves().map((c) => c.input.retrievalQuery)).toEqual([
      { text: 'And now?' },
      { text: 'And now?' },
    ]);
    expect(converseCalls).toHaveLength(1);
    expect(chunks[chunks.length - 1].stopReason).toBe('end_turn');
  });

  test('managed and other knowledge bases together are searched with Retrieve, each in its own way', async () => {
    await ask(bedrockKbApi, [
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: selecting(['laws', 'team', 'guide']),
      },
    ]);
    expect(sent().map((c) => c.constructor.name)).not.toContain(
      'AgenticRetrieveStreamCommand'
    );
    const configOf = (id: string) =>
      retrieves().find((c) => c.input.knowledgeBaseId === id).input
        .retrievalConfiguration;
    expect(Object.keys(configOf('KBGUIDE'))).toEqual([
      'managedSearchConfiguration',
    ]);
    expect(
      configOf('KBTEAM').vectorSearchConfiguration.overrideSearchType
    ).toBe('HYBRID');
    expect(
      configOf('KBLAW').vectorSearchConfiguration.overrideSearchType
    ).toBeUndefined();
    expect(converseCalls).toHaveLength(1);
  });

  test('each knowledge base gets its own filters, and only the picked filters it defines', async () => {
    await ask(bedrockKbApi, [
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: [
          json('filter', categoryFilter),
          json('filter', yearFilter),
          ...selecting(['default', 'laws', 'team'])!,
        ],
      },
    ]);
    const filterOf = (id: string) =>
      retrieves().find((c) => c.input.knowledgeBaseId === id).input
        .retrievalConfiguration.vectorSearchConfiguration.filter;
    // The global filters: the category filter, not the year filter of team
    expect(filterOf('KBPRIMARY')).toEqual(categoryFilter);
    expect(filterOf('KBLAW')).toEqual(categoryFilter);
    // Team's own filters, instead of the global ones
    expect(filterOf('KBTEAM')).toEqual({ andAll: [tenantFilter, yearFilter] });
  });

  const vectorFilterOf = (id: string) =>
    retrieves().find((c) => c.input.knowledgeBaseId === id)?.input
      .retrievalConfiguration.vectorSearchConfiguration.filter;

  test('a picked filter with an operator S3 Vectors refuses is left out there only', async () => {
    const prefix = { startsWith: { key: 'category', value: 'ru' } };
    const chunks = await ask(bedrockKbApi, [
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: [json('filter', prefix), ...selecting(['laws', 'wiki'])!],
      },
    ]);
    expect(retrieves().map((c) => c.input.knowledgeBaseId)).toEqual([
      'KBLAW',
      'KBWIKI',
    ]);
    expect(vectorFilterOf('KBLAW')).toBeUndefined();
    expect(vectorFilterOf('KBWIKI')).toEqual(prefix);
    expect(converseCalls).toHaveLength(1);
    expect(chunks[chunks.length - 1].stopReason).toBe('end_turn');
  });

  test('a knowledge base that refuses an operator of an access filter is not searched, the others are', async () => {
    const hidden = { stringContains: { key: 'tenant', value: 'blu' } };
    mockHiddenFilters.push(hidden);
    const chunks = await ask(bedrockKbApi, [
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: [
          json('filter', categoryFilter),
          ...selecting(['laws', 'team', 'wiki'])!,
        ],
      },
    ]);
    // Laws (S3 Vectors) has the global hidden filter; team has its own
    expect(retrieves().map((c) => c.input.knowledgeBaseId)).toEqual([
      'KBTEAM',
      'KBWIKI',
    ]);
    expect(vectorFilterOf('KBTEAM')).toEqual(tenantFilter);
    expect(vectorFilterOf('KBWIKI')).toEqual({
      andAll: [hidden, categoryFilter],
    });
    expect(converseCalls).toHaveLength(1);
    expect(chunks[chunks.length - 1].stopReason).toBe('end_turn');
  });

  test('when no selected knowledge base can apply its access filters, nothing is searched and the model still answers', async () => {
    mockHiddenFilters.push({ startsWith: { key: 'tenant', value: 'b' } });
    const chunks = await ask(bedrockKbApi, [
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: selecting(['laws']),
      },
    ]);
    expect(sent()).toHaveLength(0);
    expect(converseCalls).toHaveLength(1);
    expect(chunks[chunks.length - 1].stopReason).toBe('end_turn');
  });

  test('managed knowledge bases alone get one retriever for each, described', async () => {
    const chunks = await ask(bedrockKbApi, [
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: selecting(['guide']),
      },
    ]);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].constructor.name).toBe('AgenticRetrieveStreamCommand');
    expect(
      sent()[0].input.retrievers.map(
        (r: {
          description?: string;
          configuration: { knowledgeBase: { knowledgeBaseId: string } };
        }) => [r.description, r.configuration.knowledgeBase.knowledgeBaseId]
      )
    ).toEqual([['Guide: guide', 'KBGUIDE']]);
    // The result names its retriever, so the footnote names the knowledge base
    expect(textOf(chunks)).toContain('[^0]: [Guide: guide]');
  });
});
