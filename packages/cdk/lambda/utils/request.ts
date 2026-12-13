import { RetrievalFilter } from '@aws-sdk/client-bedrock-agent-runtime';
import {
  DEFAULT_KNOWLEDGE_BASE_KEY,
  filterSupportedBy,
  knowledgeBaseFilters,
} from '@generative-ai-use-cases/common';
import { verifyToken } from './auth';
import type { KnowledgeBaseEntry } from './knowledgeBases';

/**
 * The Knowledge Base filters that apply to the caller in each knowledge base:
 * the hidden static filters plus the user-attribute (dynamic) filters of that
 * knowledge base (its own, or the global ones), from the verified id token.
 * Returns null when the token cannot be verified, and the caller must then
 * deny.
 *
 * Filters a user picks in the UI and AI-derived implicit filters narrow a
 * search; they are not access rules and are not part of this set.
 */
export const callerRetrievalFiltersByKnowledgeBase = async (
  idToken: string | undefined
): Promise<((knowledgeBaseKey: string) => RetrievalFilter[]) | null> => {
  const payload = await verifyToken(idToken ?? '');
  if (!payload) return null;
  return (knowledgeBaseKey) => {
    const filters = knowledgeBaseFilters(knowledgeBaseKey);
    return [
      ...filters.hiddenStaticExplicitFilters,
      ...filters.getDynamicFilters(payload),
    ];
  };
};

/** The caller's filters in one knowledge base (the primary one by default) */
export const callerRetrievalFilters = async (
  idToken: string | undefined,
  knowledgeBaseKey: string = DEFAULT_KNOWLEDGE_BASE_KEY
): Promise<RetrievalFilter[] | null> => {
  const filtersOf = await callerRetrievalFiltersByKnowledgeBase(idToken);
  return filtersOf ? filtersOf(knowledgeBaseKey) : null;
};

/** Combine filters into the single `RetrievalFilter` Bedrock takes. */
export const combineFilters = (
  filters: RetrievalFilter[]
): RetrievalFilter | undefined => {
  if (filters.length === 0) return undefined;
  if (filters.length === 1) return filters[0];
  return { andAll: filters };
};

/** The knowledge bases to search, and the filter of each */
export type KnowledgeBaseSearches = {
  knowledgeBases: KnowledgeBaseEntry[];
  filterOf: (kb: KnowledgeBaseEntry) => RetrievalFilter | undefined;
};

/**
 * The knowledge bases to search and the filter of each, for its storage
 * type: S3 Vectors and managed knowledge bases refuse some operators
 * (`unsupportedFilterOperators`), and Retrieve then fails.
 *
 * - A filter the user picked only narrows a search, so one with such an
 *   operator is left out for that knowledge base.
 * - An access filter (hidden static or user-attribute) cannot be left out,
 *   so a knowledge base that refuses one is not searched at all, rather than
 *   searched without it. The others are still searched.
 */
export const knowledgeBaseSearches = (
  knowledgeBases: KnowledgeBaseEntry[],
  accessFiltersOf: (knowledgeBaseKey: string) => RetrievalFilter[],
  pickedFiltersOf: (knowledgeBaseKey: string) => RetrievalFilter[] = () => []
): KnowledgeBaseSearches => {
  const filters = new Map<string, RetrievalFilter | undefined>();
  for (const kb of knowledgeBases) {
    const supported = (filter: RetrievalFilter) =>
      filterSupportedBy(filter, kb.storageType);
    const access = accessFiltersOf(kb.key);
    if (!access.every(supported)) {
      console.warn(
        `Knowledge base ${kb.key} is not searched: its ${kb.storageType} storage does not take an operator of its access filters`
      );
      continue;
    }
    filters.set(
      kb.key,
      combineFilters([...access, ...pickedFiltersOf(kb.key).filter(supported)])
    );
  }
  return {
    knowledgeBases: knowledgeBases.filter((kb) => filters.has(kb.key)),
    filterOf: (kb) => filters.get(kb.key),
  };
};
