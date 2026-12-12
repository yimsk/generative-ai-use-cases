import { RetrievalFilter } from '@aws-sdk/client-bedrock-agent-runtime';
import {
  DEFAULT_KNOWLEDGE_BASE_KEY,
  knowledgeBaseFilters,
} from '@generative-ai-use-cases/common';
import { verifyToken } from './auth';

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
