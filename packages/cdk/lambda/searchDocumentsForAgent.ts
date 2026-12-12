import {
  KnowledgeBaseRetrievalResult,
  RetrieveCommand,
  RetrievedReference,
} from '@aws-sdk/client-bedrock-agent-runtime';
import { initBedrockAgentRuntimeClient } from './utils/bedrockClient';
import { knowledgeBaseRetrievalConfiguration } from './utils/knowledgeBaseRetrieval';
import { callerRetrievalFilters, combineFilters } from './utils/request';
import {
  buildRefUrl,
  resolveDisplayTitle,
  resolveSourceUrl,
} from './utils/bedrockKbApi';
import {
  KnowledgeBaseEntry,
  configuredKnowledgeBases,
  hasAdditionalKnowledgeBases,
  retrieveFromKnowledgeBases,
} from './utils/knowledgeBases';

/**
 * The document search of Agent Builder agents (#1870), invoked by the
 * AgentCore runtime when an agent decides to search.
 *
 * The runtime passes the caller's id token, which it has verified too. The
 * search applies the same filters as the RAG chat (hidden static filters and
 * the user's attributes), so an agent finds only the documents its user may
 * see. Without a verified token nothing is searched.
 *
 * With additional knowledge bases the runtime names the ones to search by
 * their keys (`knowledgeBaseKeys`); without them, the primary one. Results
 * of several are merged by score.
 */

const MODEL_REGION = process.env.MODEL_REGION as string;
// Hybrid search is an option of OpenSearch Serverless; a managed knowledge
// base always searches that way
const HYBRID_SEARCH = process.env.KNOWLEDGE_BASE_HYBRID_SEARCH === 'true';

export const DEFAULT_RESULTS = 5;
export const MAX_RESULTS = 10;
// Each passage is cut to this many characters to keep the agent's context small
export const MAX_PASSAGE_CHARS = 2000;

export type SearchDocumentsEvent = {
  idToken?: string;
  query?: string;
  numberOfResults?: number;
  knowledgeBaseKeys?: string[];
};

export type SearchDocumentsResult =
  | {
      results: {
        title: string;
        url?: string;
        text: string;
        score?: number;
        // The label of the knowledge base, with additional knowledge bases
        knowledgeBase?: string;
      }[];
    }
  | { error: string };

// The knowledge bases the event names, or a message for keys that are not
// known
const knowledgeBasesOf = (
  keys: unknown
): KnowledgeBaseEntry[] | { error: string } => {
  const all = configuredKnowledgeBases();
  if (keys === undefined) return [all[0]];
  if (!Array.isArray(keys) || !keys.every((key) => typeof key === 'string')) {
    return { error: 'knowledgeBaseKeys must be a list of keys' };
  }
  const unknown = keys.filter((key) => !all.some((kb) => kb.key === key));
  if (unknown.length > 0) {
    return { error: `Unknown knowledge bases: ${unknown.join(', ')}` };
  }
  const selected = all.filter((kb) => keys.includes(kb.key));
  return selected.length > 0 ? selected : [all[0]];
};

export const handler = async (
  event: SearchDocumentsEvent
): Promise<SearchDocumentsResult> => {
  const query = event?.query?.trim();
  if (!query) return { error: 'query is required' };

  const knowledgeBases = knowledgeBasesOf(event.knowledgeBaseKeys);
  if (!Array.isArray(knowledgeBases)) return knowledgeBases;

  const filters = await callerRetrievalFilters(event.idToken);
  if (filters === null) return { error: 'Unauthorized' };

  const numberOfResults = Math.min(
    Math.max(Math.trunc(event.numberOfResults ?? DEFAULT_RESULTS), 1),
    MAX_RESULTS
  );

  let retrieved: (KnowledgeBaseRetrievalResult & { label: string })[];
  if (knowledgeBases.length === 1) {
    const [knowledgeBase] = knowledgeBases;
    const client = await initBedrockAgentRuntimeClient({
      region: MODEL_REGION,
    });
    const res = await client.send(
      new RetrieveCommand({
        knowledgeBaseId: knowledgeBase.knowledgeBaseId,
        retrievalQuery: { text: query },
        // The same settings as the RAG chat's search: a managed knowledge base
        // takes managedSearchConfiguration, the others vectorSearchConfiguration
        retrievalConfiguration: knowledgeBaseRetrievalConfiguration({
          numberOfResults,
          hybridSearch: HYBRID_SEARCH,
          filter: combineFilters(filters),
        }),
      })
    );
    retrieved = (res.retrievalResults ?? []).map((result) => ({
      ...result,
      label: knowledgeBase.label,
    }));
  } else {
    // Merged by score, without reranking: this function may only retrieve
    retrieved = (
      await retrieveFromKnowledgeBases(knowledgeBases, {
        query,
        numberOfResults,
        maxResults: numberOfResults,
        filter: combineFilters(filters),
        hybridSearch: HYBRID_SEARCH,
        region: MODEL_REGION,
      })
    ).map(({ knowledgeBase, ...result }) => ({
      ...result,
      label: knowledgeBase.label,
    }));
  }

  const labelled = hasAdditionalKnowledgeBases();
  return {
    results: retrieved.map(({ label, ...result }) => {
      const ref = result as RetrievedReference;
      const url = resolveSourceUrl(ref);
      const page = ref.metadata?.['x-amz-bedrock-kb-document-page-number'] as
        | string
        | number
        | undefined;
      return {
        title: url ? resolveDisplayTitle(ref, url) : 'document',
        ...(url && {
          url: buildRefUrl(
            ref,
            url,
            page === undefined ? undefined : String(page)
          ),
        }),
        text: (result.content?.text ?? '').slice(0, MAX_PASSAGE_CHARS),
        ...(result.score !== undefined && { score: result.score }),
        ...(labelled && { knowledgeBase: label }),
      };
    }),
  };
};
