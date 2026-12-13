import {
  AgenticRetrieveStreamCommand,
  DependencyFailedException,
  GuardrailConfiguration,
  ImplicitFilterConfiguration,
  OrchestrationConfiguration,
  RetrievalFilter,
  RetrieveAndGenerateStreamCommand,
  RetrievedReference,
  ServiceQuotaExceededException,
  ThrottlingException,
} from '@aws-sdk/client-bedrock-agent-runtime';

import {
  ApiInterface,
  Model,
  RequestMetadata,
  StreamingChunk,
  UnrecordedMessage,
} from 'generative-ai-use-cases';
import {
  knowledgeBaseFilters,
  userFiltersForKnowledgeBase,
} from '@generative-ai-use-cases/common';
import { streamingChunk } from './streamingChunk';
import { classifyStreamingError } from './streamingError';
import {
  KnowledgeBaseSearches,
  callerRetrievalFiltersByKnowledgeBase,
  knowledgeBaseSearches,
} from './request';
import { initBedrockAgentRuntimeClient } from './bedrockClient';
import { knowledgeBaseRetrievalConfiguration } from './knowledgeBaseRetrieval';
import bedrockApi from './bedrockApi';
import {
  KnowledgeBaseEntry,
  KnowledgeBasePassage,
  MULTI_KNOWLEDGE_BASE_MAX_RESULTS,
  MULTI_KNOWLEDGE_BASE_RESULTS_PER_KNOWLEDGE_BASE,
  hasAdditionalKnowledgeBases,
  passagePageNumber,
  retrieveFromKnowledgeBases,
  selectKnowledgeBases,
} from './knowledgeBases';

const MODEL_REGION = process.env.MODEL_REGION as string;

// Build a human-readable short label from a URL
// e.g. "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2036.htm"
//   -> "nta.go.jp/.../shotoku/2036.htm"
const shortenUrl = (rawUrl: string, maxLen = 60): string => {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '');
    const path = decodeURIComponent(u.pathname).replace(/\/$/, '');
    const full = `${host}${path}`;
    if (full.length <= maxLen) return full;
    const segments = path.split('/').filter(Boolean);
    const tail = segments.slice(-2).join('/');
    const short = `${host}/.../${tail}`;
    return short.length <= maxLen ? short : `${host}/.../${segments.at(-1)}`;
  } catch {
    return rawUrl;
  }
};

// Convert s3://<BUCKET>/<PREFIX> to https://s3.<REGION>.amazonaws.com/<BUCKET>/<PREFIX>
const convertS3UriToUrl = (s3Uri: string, region: string): string => {
  const result = /^s3:\/\/(?<bucketName>.+?)\/(?<prefix>.+)/.exec(s3Uri);
  if (!result) return '';
  const { bucketName, prefix } = result.groups as {
    bucketName: string;
    prefix: string;
  };
  return `https://s3.${region}.amazonaws.com/${bucketName}/${prefix}`;
};

// Resolve source URL from a retrieved reference
export const resolveSourceUrl = (
  ref: RetrievedReference
): string | undefined => {
  const region = process.env.MODEL_REGION || '';
  if (ref?.location?.s3Location?.uri) {
    const uri = ref.location.s3Location.uri;
    // A managed knowledge base gives the object's https URL already
    return uri.startsWith('https://') ? uri : convertS3UriToUrl(uri, region);
  }
  if (ref?.location?.webLocation?.url) {
    return ref.location.webLocation.url;
  }
  // Fallback: the source URI metadata (a managed knowledge base names its
  // reserved metadata with an underscore prefix)
  const sourceUri = (ref?.metadata?.['x-amz-bedrock-kb-source-uri'] ??
    ref?.metadata?.['_source_uri']) as string | undefined;
  if (!sourceUri) return undefined;
  return sourceUri.startsWith('s3://')
    ? convertS3UriToUrl(sourceUri, region)
    : sourceUri;
};

// Resolve display title from a retrieved reference
export const resolveDisplayTitle = (
  ref: RetrievedReference,
  url: string
): string => {
  const metadataTitle =
    (ref?.metadata?.['title'] as string | undefined) ||
    (ref?.metadata?.['x-amz-bedrock-kb-document-title'] as
      | string
      | undefined) ||
    (ref?.metadata?.['_document_title'] as string | undefined);
  if (metadataTitle) return metadataTitle;

  const isWebSource = !ref?.location?.s3Location?.uri;
  return isWebSource
    ? shortenUrl(url)
    : url
        .split('/')
        .pop()
        ?.split('?')[0]
        ?.replace(/\.(html?|pdf)$/i, '') || url;
};

// Build reference URL with encoding and page anchor
export const buildRefUrl = (
  ref: RetrievedReference,
  url: string,
  pageNumber?: string
): string => {
  const isWebSource = !ref?.location?.s3Location?.uri;
  if (isWebSource) return url;
  const fileName = url.split('/').pop() || '';
  try {
    const encoded = encodeURIComponent(fileName);
    return `${url.replace(fileName, encoded)}${pageNumber ? `#page=${pageNumber}` : ''}`;
  } catch {
    return url;
  }
};

const getImplicitFilters = (
  knowledgeBase: KnowledgeBaseEntry
): ImplicitFilterConfiguration | undefined => {
  // Currently only supports Claude 3.5 Sonnet
  const modelId = 'anthropic.claude-3-5-sonnet-20240620-v1:0';
  const { implicitFilters } = knowledgeBaseFilters(knowledgeBase.key);

  if (implicitFilters.length === 0) {
    return undefined;
  } else {
    return {
      metadataAttributes: implicitFilters,
      modelArn: `arn:aws:bedrock:${process.env.MODEL_REGION}::foundation-model/${modelId}`,
    };
  }
};

// The filters the user picked, from the last message
const getUserDefinedFilters = (
  messages: UnrecordedMessage[]
): RetrievalFilter[] =>
  (messages[messages.length - 1]?.extraData ?? [])
    .filter((extra) => extra.type === 'json' && extra.name === 'filter')
    .map((extra) => JSON.parse(extra.source.data) as RetrievalFilter);

/**
 * The selected knowledge bases to search, and the filter of each: its hidden
 * and user-attribute filters (its own or the global ones), and the filters
 * the user picked that it defines, as its storage type takes them
 * (knowledgeBaseSearches).
 */
const getExplicitFilters = async (
  messages: UnrecordedMessage[],
  knowledgeBases: KnowledgeBaseEntry[],
  idToken?: string
): Promise<KnowledgeBaseSearches> => {
  const accessFiltersOf = await callerRetrievalFiltersByKnowledgeBase(idToken);
  // The hidden and user-attribute filters are access rules, so a request
  // whose token cannot be verified is refused rather than run unfiltered.
  if (!accessFiltersOf) throw new Error('Invalid id token');

  const userDefinedFilters = getUserDefinedFilters(messages);
  return knowledgeBaseSearches(knowledgeBases, accessFiltersOf, (key) =>
    userFiltersForKnowledgeBase(key, userDefinedFilters)
  );
};

/**
 * The knowledge bases the user picked, from the `knowledgeBases` entry of
 * the last message. Without one, the primary knowledge base.
 */
const getSelectedKnowledgeBases = (
  messages: UnrecordedMessage[]
): KnowledgeBaseEntry[] => {
  const entry = messages[messages.length - 1]?.extraData?.find(
    (extra) => extra.type === 'json' && extra.name === 'knowledgeBases'
  );
  let keys: string[] | undefined;
  try {
    const parsed: unknown = entry ? JSON.parse(entry.source.data) : undefined;
    if (
      Array.isArray(parsed) &&
      parsed.every((key) => typeof key === 'string')
    ) {
      keys = parsed;
    }
  } catch {
    keys = undefined;
  }
  return selectKnowledgeBases(keys);
};

// With additional knowledge bases, a footnote names the knowledge base of
// its source
const footnoteTitle = (title: string, label: string | undefined): string =>
  label && hasAdditionalKnowledgeBases() ? `${label}: ${title}` : title;

// The knowledge base a managed result came from: its retriever is named by
// the knowledge base's id or ARN
const knowledgeBaseOfRetriever = (
  knowledgeBases: KnowledgeBaseEntry[],
  identifier: string | undefined
): KnowledgeBaseEntry | undefined =>
  identifier
    ? knowledgeBases.find(
        (kb) =>
          kb.knowledgeBaseId === identifier ||
          identifier.endsWith(`/${kb.knowledgeBaseId}`)
      )
    : undefined;

const getRerankingModelArn = (): string | undefined => {
  if (!process.env.RERANKING_MODEL_ID) return undefined;
  return `arn:aws:bedrock:${process.env.MODEL_REGION}::foundation-model/${process.env.RERANKING_MODEL_ID}`;
};

const getGuardrailConfig = (): GuardrailConfiguration | undefined => {
  if (process.env.GUARDRAIL_IDENTIFIER && process.env.GUARDRAIL_VERSION) {
    return {
      guardrailId: process.env.GUARDRAIL_IDENTIFIER,
      guardrailVersion: process.env.GUARDRAIL_VERSION,
    };
  }
  return undefined;
};

const getOrchestrationConfig = (): OrchestrationConfiguration => {
  const config: OrchestrationConfiguration = {
    promptTemplate: {
      textPromptTemplate: `$conversation_history$

$query$

$output_format_instructions$`,
    },
  };

  if (process.env.QUERY_DECOMPOSITION_ENABLED === 'true') {
    config.queryTransformationConfiguration = {
      type: 'QUERY_DECOMPOSITION',
    };
  }

  return config;
};

// A managed knowledge base does not take RetrieveAndGenerate. It answers
// through agentic retrieval instead: a model plans sub-queries, searches for
// each, and writes the answer with citations. 3 iterations is what AWS
// suggests for a single knowledge base; it bounds the time and the model calls.
// Agentic retrieval takes managed knowledge bases only, so a selection that
// mixes storage types is searched with Retrieve instead.
const MANAGED_MAX_AGENT_ITERATION = 3;

/**
 * The answer of a managed knowledge base, with footnotes like those of
 * RetrieveAndGenerate. The answer text arrives all at once just before the
 * result, so it is written out from the result, where the citations give
 * the span of the answer that each source supports.
 */
async function* invokeManagedKnowledgeBase(
  model: Model,
  messages: UnrecordedMessage[],
  filterOf: (kb: KnowledgeBaseEntry) => RetrievalFilter | undefined,
  knowledgeBases: KnowledgeBaseEntry[]
) {
  // With additional knowledge bases the model is told what each one holds
  const describe = hasAdditionalKnowledgeBases();
  const rerankingModelArn = getRerankingModelArn();
  const guardrail = getGuardrailConfig();
  const command = new AgenticRetrieveStreamCommand({
    // The conversation so far, so a follow-up question is understood
    messages: messages
      .filter(
        (message) =>
          (message.role === 'user' || message.role === 'assistant') &&
          message.content
      )
      .map((message) => ({
        role: message.role as 'user' | 'assistant',
        content: { text: message.content },
      })),
    retrievers: knowledgeBases.map((kb) => {
      const filter = filterOf(kb);
      return {
        ...(describe && { description: `${kb.label}: ${kb.description}` }),
        configuration: {
          knowledgeBase: {
            knowledgeBaseId: kb.knowledgeBaseId,
            ...(filter && { retrievalOverrides: { filter } }),
          },
        },
      };
    }),
    agenticRetrieveConfiguration: {
      foundationModelType: 'CUSTOM',
      foundationModelConfiguration: {
        type: 'BEDROCK_FOUNDATION_MODEL',
        bedrockFoundationModelConfiguration: {
          modelConfiguration: { modelArn: model.modelId },
        },
      },
      ...(rerankingModelArn && {
        rerankingModelType: 'CUSTOM',
        rerankingConfiguration: {
          type: 'BEDROCK_RERANKING_MODEL',
          bedrockRerankingConfiguration: {
            modelConfiguration: { modelArn: rerankingModelArn },
          },
        },
      }),
      maxAgentIteration: MANAGED_MAX_AGENT_ITERATION,
    },
    ...(guardrail && {
      policyConfiguration: {
        bedrockGuardrailConfiguration: {
          guardrailId: guardrail.guardrailId,
          guardrailVersion: guardrail.guardrailVersion,
        },
      },
    }),
  });

  const client = await initBedrockAgentRuntimeClient({ region: MODEL_REGION });
  const res = await client.send(command);
  if (!res.stream) return;

  for await (const event of res.stream) {
    if (!event.result) continue;
    const results = event.result.results ?? [];
    const answer = event.result.generatedResponse?.answer ?? '';
    const citations = [...(event.result.generatedResponse?.citations ?? [])]
      .filter((citation) => citation.endIndex !== undefined)
      .sort((a, b) => (a.endIndex ?? 0) - (b.endIndex ?? 0));

    const sources: {
      [url: string]: { refId: number; title: string; pageNumber?: string };
    } = {};
    let position = 0;
    for (const citation of citations) {
      const end = Math.min(citation.endIndex ?? 0, answer.length);
      if (end > position) {
        yield streamingChunk({ text: answer.slice(position, end) });
        position = end;
      }
      // Two passages of the same page mark one source, once
      const marked = new Set<number>();
      for (const reference of citation.references ?? []) {
        const result = results[reference.resultIndex ?? -1];
        if (!result) continue;
        const ref: RetrievedReference = {
          content: { text: result.content?.text },
          metadata: result.metadata,
          location: {
            type: 'S3',
            s3Location: { uri: result.metadata?.['_source_uri'] as string },
          },
        };
        const url = resolveSourceUrl(ref);
        if (!url) continue;
        const pageNumber =
          result.metadata?.['_excerpt_page_number']?.toString();
        const refUrl = buildRefUrl(ref, url, pageNumber);
        if (sources[refUrl] === undefined) {
          sources[refUrl] = {
            refId: Object.keys(sources).length,
            title: footnoteTitle(
              resolveDisplayTitle(ref, url),
              knowledgeBaseOfRetriever(
                knowledgeBases,
                result.sourceRetriever?.identifier
              )?.label
            ),
            pageNumber,
          };
        }
        const refId = sources[refUrl].refId;
        if (marked.has(refId)) continue;
        marked.add(refId);
        yield streamingChunk({ text: `[^${refId}]` });
      }
    }
    if (answer.length > position) {
      yield streamingChunk({ text: answer.slice(position) });
    }
    for (const [url, { refId, title, pageNumber }] of Object.entries(sources)) {
      yield streamingChunk({
        text: `\n[^${refId}]: [${title}${pageNumber ? `(${pageNumber} page)` : ''}](${url})`,
      });
    }
  }
}

// Earlier answers carry footnotes; the model is given them without
const stripFootnotes = (text: string): string =>
  text
    .replace(/\n?\[\^\d+\]:[^\n]*/g, '')
    .replace(/\[\^\d+\]/g, '')
    .trim();

// Sub-queries a question is split into at most, with query decomposition
const MAX_SUB_QUERIES = 3;

export type SearchQueries = {
  // The question, understandable without the conversation
  query: string;
  // Simpler queries that together cover it (query decomposition)
  subQueries: string[];
};

const searchQueryPrompt = (
  conversation: UnrecordedMessage[],
  decompose: boolean
): string => `<conversation>
${conversation
  .map(
    (message) =>
      `<${message.role}>${
        message.role === 'assistant'
          ? stripFootnotes(message.content)
          : message.content
      }</${message.role}>`
  )
  .join('\n')}
</conversation>

Rewrite the last user message as a query for a document search that can be understood without the conversation: replace what it refers to in earlier messages with what it means, and keep its language.${
  decompose
    ? ` Also split it into at most ${MAX_SUB_QUERIES} simpler queries that together cover it, each understandable alone; give one when it is already simple.`
    : ''
}
Reply with only a JSON object: ${
  decompose
    ? '{"query": "...", "subQueries": ["...", "..."]}'
    : '{"query": "..."}'
}`;

// The model's reply; anything it cannot be read from is the last message
const parseSearchQueries = (text: string, fallback: string): SearchQueries => {
  try {
    const parsed: unknown = JSON.parse(
      text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
    );
    const { query, subQueries } = (parsed ?? {}) as Record<string, unknown>;
    return {
      query:
        typeof query === 'string' && query.trim() ? query.trim() : fallback,
      subQueries: Array.isArray(subQueries)
        ? subQueries
            .filter((q): q is string => typeof q === 'string' && !!q.trim())
            .map((q) => q.trim())
            .slice(0, MAX_SUB_QUERIES)
        : [],
    };
  } catch {
    console.warn('Could not read the search queries:', text);
    return { query: fallback, subQueries: [] };
  }
};

/**
 * The queries to search several knowledge bases with. A follow-up question
 * ("And the deadline?") means little alone, so the chat model rewrites it
 * with the conversation into one that stands alone, as RetrieveAndGenerate
 * does for one knowledge base. With query decomposition it also splits the
 * question into simpler queries. The first question of a chat is searched
 * as it is, without a model call, unless it is to be split.
 */
export const searchQueries = async (
  model: Model,
  conversation: UnrecordedMessage[],
  id: string,
  requestMetadata?: RequestMetadata
): Promise<SearchQueries> => {
  const last = conversation[conversation.length - 1]?.content ?? '';
  const decompose = process.env.QUERY_DECOMPOSITION_ENABLED === 'true';
  if (conversation.length <= 1 && !decompose) {
    return { query: last, subQueries: [] };
  }
  let reply: string;
  try {
    reply = await bedrockApi.invoke(
      {
        type: 'bedrock',
        modelId: model.modelId,
        region: model.region,
        modelParameters: model.modelParameters,
      },
      [
        {
          role: 'system',
          content:
            'You write queries for a document search from a conversation. Reply with only a JSON object and no other text.',
        },
        { role: 'user', content: searchQueryPrompt(conversation, decompose) },
      ],
      id,
      requestMetadata
    );
  } catch (error) {
    // The last message is searched as it is rather than failing the answer
    console.warn('Could not write the search queries:', error);
    return { query: last, subQueries: [] };
  }
  const queries = parseSearchQueries(reply, last);
  return decompose ? queries : { ...queries, subQueries: [] };
};

const MULTI_KNOWLEDGE_BASE_INSTRUCTIONS = `Answer the user's question using only the search results above. Right after each sentence that uses a search result, write the number of that result as [^n], for example [^0] or [^0][^2]. Do not write a list of sources at the end; it is added for you. If the search results do not answer the question, say that you could not find the answer.`;

/**
 * The answer from several knowledge bases, or from managed and other ones
 * together. RetrieveAndGenerate takes only one, and agentic retrieval only
 * managed ones, so each is searched with Retrieve in the way its storage
 * type takes, with the queries from the conversation. The passages are
 * merged, and the model writes the answer through Converse with numbered
 * citations. These are rewritten to footnotes like those of
 * RetrieveAndGenerate.
 */
async function* invokeAcrossKnowledgeBases(
  model: Model,
  messages: UnrecordedMessage[],
  knowledgeBases: KnowledgeBaseEntry[],
  filterOf: (kb: KnowledgeBaseEntry) => RetrievalFilter | undefined,
  promptBase: string,
  id: string,
  idToken?: string,
  requestMetadata?: RequestMetadata
) {
  const conversation = messages.filter(
    (message) => message.role === 'user' || message.role === 'assistant'
  );
  const { query, subQueries } = await searchQueries(
    model,
    conversation,
    id,
    requestMetadata
  );
  const passages: KnowledgeBasePassage[] = await retrieveFromKnowledgeBases(
    knowledgeBases,
    {
      queries: subQueries.length > 0 ? subQueries : [query],
      numberOfResults: MULTI_KNOWLEDGE_BASE_RESULTS_PER_KNOWLEDGE_BASE,
      maxResults: MULTI_KNOWLEDGE_BASE_MAX_RESULTS,
      filterOf,
      implicitFilterConfigurationOf: getImplicitFilters,
      rerankingModelArn: getRerankingModelArn(),
      rerankQuery: query,
      region: MODEL_REGION,
    }
  );

  const results = passages.map((passage) => {
    const ref = passage as RetrievedReference;
    const url = resolveSourceUrl(ref);
    const pageNumber = passagePageNumber(
      passage,
      passage.knowledgeBase.storageType
    );
    return {
      text: passage.content?.text ?? '',
      label: passage.knowledgeBase.label,
      title: url ? resolveDisplayTitle(ref, url) : 'document',
      url: url ? buildRefUrl(ref, url, pageNumber) : undefined,
      pageNumber,
    };
  });

  const system = `${promptBase}

The current time is ${new Date().toISOString()}.

Here are the search results in numbered order:
<search_results>
${results
  .map(
    (result, index) => `<search_result number="${index}">
<source>${result.label}: ${result.title}</source>
<text>${result.text}</text>
</search_result>`
  )
  .join('\n')}
</search_results>

${MULTI_KNOWLEDGE_BASE_INSTRUCTIONS}`;

  // Footnotes are numbered by source, in the order they are first cited
  const sources: {
    [url: string]: { refId: number; title: string; pageNumber?: string };
  } = {};
  const footnoteMark = (resultNumber: number): string => {
    const result = results[resultNumber];
    if (!result?.url) return '';
    if (sources[result.url] === undefined) {
      sources[result.url] = {
        refId: Object.keys(sources).length,
        title: footnoteTitle(result.title, result.label),
        pageNumber: result.pageNumber,
      };
    }
    return `[^${sources[result.url].refId}]`;
  };

  // A citation may be split over chunks, so a trailing `[` that may start
  // one is held back until the next chunk
  let pending = '';
  const rewrite = (text: string, final: boolean): string => {
    pending += text;
    let cut = pending.length;
    const open = pending.lastIndexOf('[');
    if (
      !final &&
      open !== -1 &&
      !pending.slice(open).includes(']') &&
      pending.length - open < 12
    ) {
      cut = open;
    }
    const ready = pending.slice(0, cut);
    pending = pending.slice(cut);
    return ready.replace(/\[\^(\d+)\]/g, (_, n: string) =>
      footnoteMark(Number(n))
    );
  };
  let finished = false;
  function* finish() {
    if (finished) return;
    finished = true;
    const rest = rewrite('', true);
    if (rest) yield streamingChunk({ text: rest });
    for (const [url, { refId, title, pageNumber }] of Object.entries(sources)) {
      yield streamingChunk({
        text: `\n[^${refId}]: [${title}${pageNumber ? `(${pageNumber} page)` : ''}](${url})`,
      });
    }
  }

  let failed = false;
  for await (const line of bedrockApi.invokeStream(
    {
      type: 'bedrock',
      modelId: model.modelId,
      region: model.region,
      modelParameters: model.modelParameters,
    },
    [
      { role: 'system', content: system },
      ...conversation.map((message) => ({
        role: message.role,
        content:
          message.role === 'assistant'
            ? stripFootnotes(message.content)
            : message.content,
      })),
    ],
    id,
    idToken,
    requestMetadata
  )) {
    const chunk = JSON.parse(line) as StreamingChunk;
    if (chunk.stopReason === 'error') {
      failed = true;
      yield line;
    } else if (chunk.stopReason) {
      yield* finish();
      yield line;
    } else if (chunk.text) {
      const text = rewrite(chunk.text, false);
      yield streamingChunk({ ...chunk, text });
    } else {
      yield line;
    }
  }
  if (!failed) yield* finish();
}

const bedrockKbApi: ApiInterface = {
  invoke: async () => {
    throw new Error('Not Implemented');
  },
  invokeStream: async function* (
    model: Model,
    messages: UnrecordedMessage[],
    id: string,
    idToken?: string,
    requestMetadata?: RequestMetadata
  ) {
    try {
      // Those whose access filters cannot be applied are left out
      const { knowledgeBases, filterOf } = await getExplicitFilters(
        messages,
        getSelectedKnowledgeBases(messages),
        idToken
      );

      if (
        knowledgeBases.length > 0 &&
        knowledgeBases.every((kb) => kb.storageType === 'managed')
      ) {
        yield* invokeManagedKnowledgeBase(
          model,
          messages,
          filterOf,
          knowledgeBases
        );
        return;
      }

      const systemMessage = messages.find((msg) => msg.role === 'system');
      const userSystemContext = systemMessage?.content || '';

      const citationSuffix = `

User's question: $query$

The current time is $current_time$.

Here are the search results in numbered order:
$search_results$

$output_format_instructions$`;

      const guardrailConfiguration = getGuardrailConfig();

      const promptBase = userSystemContext
        ? userSystemContext
            .replace(/\$search_results\$/g, '')
            .replace(/\$output_format_instructions\$/g, '')
            .trim()
        : "You are a helpful assistant. Answer the user's question based on the search results.";

      // With none left to search, the model answers that it found nothing
      if (knowledgeBases.length !== 1) {
        yield* invokeAcrossKnowledgeBases(
          model,
          messages,
          knowledgeBases,
          filterOf,
          promptBase,
          id,
          idToken,
          requestMetadata
        );
        return;
      }
      const [knowledgeBase] = knowledgeBases;

      const generationConfiguration = {
        promptTemplate: {
          textPromptTemplate: promptBase + citationSuffix,
        },
        guardrailConfiguration,
      };

      const command = new RetrieveAndGenerateStreamCommand({
        input: {
          text: messages[messages.length - 1].content,
        },
        sessionId: model.sessionId,
        retrieveAndGenerateConfiguration: {
          type: 'KNOWLEDGE_BASE',
          knowledgeBaseConfiguration: {
            knowledgeBaseId: knowledgeBase.knowledgeBaseId,
            modelArn: model.modelId,
            generationConfiguration,
            retrievalConfiguration: knowledgeBaseRetrievalConfiguration(
              {
                filter: filterOf(knowledgeBase),
                implicitFilterConfiguration: getImplicitFilters(knowledgeBase),
                rerankingModelArn: getRerankingModelArn(),
              },
              false
            ),
            orchestrationConfiguration: getOrchestrationConfig(),
          },
        },
      });

      const client = await initBedrockAgentRuntimeClient({
        region: MODEL_REGION,
      });

      const res = await client.send(command);

      if (res.sessionId) {
        yield streamingChunk({ text: '', sessionId: res.sessionId });
      }

      if (!res.stream) return;

      // Track unique sources for footnote references
      const sources: {
        [key: string]: {
          refId: number;
          ref: RetrievedReference;
          displayTitle: string;
          pageNumber?: string;
        };
      } = {};

      // Buffer to handle citation insertion (citations may arrive slightly after text)
      let buffer = '';
      let currentPosition = 0;

      for await (const streamChunk of res.stream) {
        if (streamChunk.output?.text) {
          buffer += streamChunk.output.text;
          const newPosition = Math.max(0, currentPosition, buffer.length - 10);
          yield streamingChunk({
            text: buffer.slice(currentPosition, newPosition),
          });
          currentPosition = newPosition;
        } else if (streamChunk.citation) {
          const citation = streamChunk.citation;

          // Advance buffer to citation span end
          const spanEnd =
            citation.generatedResponsePart?.textResponsePart?.span?.end ?? 0;
          const newPosition = spanEnd + 1;
          if (newPosition <= buffer.length && newPosition > currentPosition) {
            yield streamingChunk({
              text: buffer.slice(currentPosition, newPosition),
            });
            currentPosition = newPosition;
          }

          // Insert inline reference numbers
          for (const ref of citation.retrievedReferences || []) {
            const url = resolveSourceUrl(ref);
            if (!url) continue;

            const pageNumber = ref?.metadata?.[
              'x-amz-bedrock-kb-document-page-number'
            ] as string | undefined;
            const refUrl = buildRefUrl(ref, url, pageNumber);

            if (sources[refUrl] === undefined) {
              sources[refUrl] = {
                refId: Object.keys(sources).length,
                ref,
                displayTitle: footnoteTitle(
                  resolveDisplayTitle(ref, url),
                  knowledgeBase.label
                ),
                pageNumber,
              };
            }
            yield streamingChunk({ text: `[^${sources[refUrl].refId}]` });
          }
        }
      }

      // Flush remaining buffer
      if (buffer.length > currentPosition) {
        yield streamingChunk({ text: buffer.slice(currentPosition) });
      }

      // Append footnote definitions
      for (const [url, { refId, displayTitle, pageNumber }] of Object.entries(
        sources
      )) {
        yield streamingChunk({
          text: `\n[^${refId}]: [${displayTitle}${pageNumber ? `(${pageNumber} page)` : ''}](${url})`,
        });
      }
    } catch (e) {
      console.error(e);
      if (
        e instanceof ThrottlingException ||
        e instanceof ServiceQuotaExceededException
      ) {
        yield streamingChunk({
          text: '',
          stopReason: 'error',
          errorCode: 'THROTTLING',
        });
      } else if (e instanceof DependencyFailedException) {
        // Not an access problem: a resource it calls (e.g. an action group's
        // Lambda function) failed (#912)
        yield streamingChunk({
          text: '',
          stopReason: 'error',
          errorCode: 'DEPENDENCY_FAILED',
        });
      } else {
        yield streamingChunk({
          text: '',
          stopReason: 'error',
          errorCode: classifyStreamingError(e),
        });
      }
    }
  },
  generateImage: async () => {
    throw new Error('Not Implemented');
  },
  generateVideo: async () => {
    throw new Error('Not Implemented');
  },
};

export default bedrockKbApi;
