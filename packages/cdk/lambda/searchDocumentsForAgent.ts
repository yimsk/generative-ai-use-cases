import { RetrievedReference } from '@aws-sdk/client-bedrock-agent-runtime';
import {
  callerRetrievalFiltersByKnowledgeBase,
  knowledgeBaseSearches,
} from './utils/request';
import {
  buildRefUrl,
  resolveDisplayTitle,
  resolveSourceUrl,
} from './utils/bedrockKbApi';
import {
  KnowledgeBaseEntry,
  configuredKnowledgeBases,
  hasAdditionalKnowledgeBases,
  passagePageNumber,
  retrieveFromKnowledgeBases,
} from './utils/knowledgeBases';

/**
 * The document search of Agent Builder agents (#1870), invoked by the
 * AgentCore runtime when an agent decides to search.
 *
 * The runtime passes the caller's id token, which it has verified too. The
 * search applies the same filters as the RAG chat (hidden static filters and
 * the user's attributes, those of each knowledge base), so an agent finds
 * only the documents its user may see. Without a verified token nothing is
 * searched, nor is a knowledge base whose storage type does not take an
 * operator of those filters.
 *
 * With additional knowledge bases the runtime names the ones to search by
 * their keys (`knowledgeBaseKeys`); without them, the primary one. Each is
 * searched in the way its storage type takes, with the agent's own query.
 * Results of several are interleaved, as their scores are not comparable.
 */

const MODEL_REGION = process.env.MODEL_REGION as string;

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

  const filtersOf = await callerRetrievalFiltersByKnowledgeBase(event.idToken);
  if (filtersOf === null) return { error: 'Unauthorized' };
  // One that cannot apply the caller's filters is not searched
  const searches = knowledgeBaseSearches(knowledgeBases, filtersOf);

  const numberOfResults = Math.min(
    Math.max(Math.trunc(event.numberOfResults ?? DEFAULT_RESULTS), 1),
    MAX_RESULTS
  );

  // Without reranking: this function may only retrieve
  const retrieved = await retrieveFromKnowledgeBases(searches.knowledgeBases, {
    queries: [query],
    numberOfResults,
    maxResults: numberOfResults,
    filterOf: searches.filterOf,
    region: MODEL_REGION,
  });

  const labelled = hasAdditionalKnowledgeBases();
  return {
    results: retrieved.map(({ knowledgeBase, ...result }) => {
      const ref = result as RetrievedReference;
      const url = resolveSourceUrl(ref);
      const page = passagePageNumber(result, knowledgeBase.storageType);
      return {
        title: url ? resolveDisplayTitle(ref, url) : 'document',
        ...(url && { url: buildRefUrl(ref, url, page) }),
        text: (result.content?.text ?? '').slice(0, MAX_PASSAGE_CHARS),
        ...(result.score !== undefined && { score: result.score }),
        ...(labelled && { knowledgeBase: knowledgeBase.label }),
      };
    }),
  };
};
