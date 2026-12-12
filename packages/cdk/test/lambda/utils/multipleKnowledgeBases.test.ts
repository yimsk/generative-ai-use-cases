import {
  ApiInterface,
  Model,
  UnrecordedMessage,
} from 'generative-ai-use-cases';

// The RAG chat with additional knowledge bases (ragKnowledgeBaseAdditional):
// the user picks which ones to search.

process.env.KNOWLEDGE_BASE_ID = 'KBPRIMARY';
process.env.KNOWLEDGE_BASE_ADDITIONAL = JSON.stringify([
  { key: 'kb1', label: 'Laws', description: 'laws', knowledgeBaseId: 'KBLAW' },
  { key: 'kb2', label: 'Team', description: 'team', knowledgeBaseId: 'KBTEAM' },
]);
process.env.MODEL_REGION = 'ap-northeast-1';

type Command = {
  constructor: { name: string };
  input: { knowledgeBaseId: string };
};
// Every command sent to the agent runtime
const mockSend = jest.fn();
const sent = () => mockSend.mock.calls.map(([command]) => command);

const retrieved = (knowledgeBaseId: string) => ({
  retrievalResults: [
    {
      content: { text: `passage of ${knowledgeBaseId}` },
      location: {
        s3Location: { uri: `s3://bucket/docs/${knowledgeBaseId}.pdf` },
      },
      score: knowledgeBaseId === 'KBTEAM' ? 0.9 : 0.4,
    },
  ],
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
                      'https://bucket.s3.ap-northeast-1.amazonaws.com/docs/law.pdf',
                  },
                  sourceRetriever: { identifier: 'KBLAW' },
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

// The model's answer, in chunks that split a citation
const converseCalls: { model: Model; messages: UnrecordedMessage[] }[] = [];
jest.mock('../../../lambda/utils/bedrockApi', () => ({
  __esModule: true,
  default: {
    invokeStream: async function* (
      model: Model,
      messages: UnrecordedMessage[]
    ) {
      converseCalls.push({ model, messages });
      yield JSON.stringify({ text: 'Team says Y.[' }) + '\n';
      yield JSON.stringify({ text: '^0] Laws say X.[^1][^0]' }) + '\n';
      yield JSON.stringify({ text: '', stopReason: 'end_turn' }) + '\n';
    },
  },
}));

jest.mock('../../../lambda/utils/auth', () => ({
  verifyToken: async () => ({ sub: 'user' }),
}));

const model: Model = { type: 'bedrockKb', modelId: 'anthropic.claude' };

const selecting = (keys: string[]): UnrecordedMessage['extraData'] => [
  {
    type: 'json',
    name: 'knowledgeBases',
    source: {
      type: 'json',
      mediaType: 'application/json',
      data: JSON.stringify(keys),
    },
  },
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
  converseCalls.length = 0;
});

describe('RAG chat with several knowledge bases', () => {
  test('one knowledge base answers through RetrieveAndGenerate, with its label', async () => {
    const chunks = await ask(bedrockKbApi, [
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: selecting(['kb1']),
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

  test('several are searched with Retrieve, and the model answers with labelled footnotes', async () => {
    const chunks = await ask(bedrockKbApi, [
      { role: 'system', content: 'Answer from the documents.' },
      { role: 'user', content: 'Before' },
      {
        role: 'assistant',
        content: 'Old answer.[^0]\n[^0]: [old](https://example.com/old.pdf)',
      },
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: selecting(['default', 'kb1', 'kb2']),
      },
    ]);

    expect(sent().map((c) => c.constructor.name)).toEqual([
      'RetrieveCommand',
      'RetrieveCommand',
      'RetrieveCommand',
    ]);
    expect(sent().map((c) => c.input.knowledgeBaseId)).toEqual([
      'KBPRIMARY',
      'KBLAW',
      'KBTEAM',
    ]);
    expect(sent()[0].input.retrievalQuery).toEqual({
      text: 'What is the rule?',
    });

    // Converse with the passages in the system prompt, by score, and the
    // earlier answer without its footnotes
    expect(converseCalls).toHaveLength(1);
    const [{ model: used, messages }] = converseCalls;
    expect(used.type).toBe('bedrock');
    expect(used.sessionId).toBeUndefined();
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('Answer from the documents.');
    const system = messages[0].content;
    expect(system.indexOf('passage of KBTEAM')).toBeLessThan(
      system.indexOf('passage of KBPRIMARY')
    );
    expect(messages.slice(1)).toEqual([
      { role: 'user', content: 'Before' },
      { role: 'assistant', content: 'Old answer.' },
      { role: 'user', content: 'What is the rule?' },
    ]);

    // Citations become footnotes by source, before the stop
    expect(textOf(chunks)).toBe(
      'Team says Y.[^0] Laws say X.[^1][^0]' +
        '\n[^0]: [Team: KBTEAM](https://s3.ap-northeast-1.amazonaws.com/bucket/docs/KBTEAM.pdf)' +
        '\n[^1]: [Default: KBPRIMARY](https://s3.ap-northeast-1.amazonaws.com/bucket/docs/KBPRIMARY.pdf)'
    );
    expect(chunks[chunks.length - 1].stopReason).toBe('end_turn');
  });

  test('a managed knowledge base gets one retriever for each, described', async () => {
    process.env.KNOWLEDGE_BASE_MANAGED = 'true';
    let managedApi: ApiInterface = bedrockKbApi;
    jest.isolateModules(() => {
      managedApi = jest.requireActual(
        '../../../lambda/utils/bedrockKbApi'
      ).default;
    });
    delete process.env.KNOWLEDGE_BASE_MANAGED;

    const chunks = await ask(managedApi, [
      {
        role: 'user',
        content: 'What is the rule?',
        extraData: selecting(['default', 'kb1']),
      },
    ]);
    expect(sent()[0].constructor.name).toBe('AgenticRetrieveStreamCommand');
    expect(
      sent()[0].input.retrievers.map(
        (r: {
          description?: string;
          configuration: { knowledgeBase: { knowledgeBaseId: string } };
        }) => [r.description, r.configuration.knowledgeBase.knowledgeBaseId]
      )
    ).toEqual([
      ['Default: The default knowledge base of this deployment', 'KBPRIMARY'],
      ['Laws: laws', 'KBLAW'],
    ]);
    // The result names its retriever, so the footnote names the knowledge base
    expect(textOf(chunks)).toContain('[^0]: [Laws: law]');
  });
});
