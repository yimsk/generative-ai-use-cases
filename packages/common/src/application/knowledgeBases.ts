import type {
  MetadataAttributeSchema,
  RetrievalFilter,
} from '@aws-sdk/client-bedrock-agent-runtime';
import type { CognitoIdTokenPayload } from 'aws-jwt-verify/jwt-model';
import type { ExplicitFilterConfiguration } from 'generative-ai-use-cases';
import {
  getDynamicFilters,
  hiddenStaticExplicitFilters,
  implicitFilters,
  perKnowledgeBaseFilters,
  userDefinedExplicitFilters,
} from '../custom/rag-knowledge-base';

/**
 * The key of the primary knowledge base (`ragKnowledgeBaseId` or the one
 * GenU creates). Additional knowledge bases have the `key` of their entry in
 * `ragKnowledgeBaseAdditional`.
 */
export const DEFAULT_KNOWLEDGE_BASE_KEY = 'default';

/** The filters of one knowledge base (custom/rag-knowledge-base.ts) */
export type KnowledgeBaseFilters = {
  getDynamicFilters: (
    idTokenPayload: CognitoIdTokenPayload
  ) => RetrievalFilter[];
  implicitFilters: MetadataAttributeSchema[];
  hiddenStaticExplicitFilters: RetrievalFilter[];
  userDefinedExplicitFilters: ExplicitFilterConfiguration[];
};

/**
 * The filters of the knowledge base with the key: its entry in
 * `perKnowledgeBaseFilters`, which replaces all the global filters, or the
 * global filters when it has none.
 */
export const knowledgeBaseFilters = (key: string): KnowledgeBaseFilters => {
  if (!Object.prototype.hasOwnProperty.call(perKnowledgeBaseFilters, key)) {
    return {
      getDynamicFilters,
      implicitFilters,
      hiddenStaticExplicitFilters,
      userDefinedExplicitFilters,
    };
  }
  const own = perKnowledgeBaseFilters[key];
  return {
    getDynamicFilters: own.getDynamicFilters ?? (() => []),
    implicitFilters: own.implicitFilters ?? [],
    hiddenStaticExplicitFilters: own.hiddenStaticExplicitFilters ?? [],
    userDefinedExplicitFilters: own.userDefinedExplicitFilters ?? [],
  };
};

/** A filter the user may pick, with the knowledge bases that define it */
export type ExplicitFilterDefinition = {
  config: ExplicitFilterConfiguration;
  knowledgeBaseKeys: string[];
};

/**
 * The filters the user may pick for the knowledge bases: each metadata key
 * once (the first definition of it), with the knowledge bases that define it.
 */
export const explicitFilterDefinitions = (
  knowledgeBaseKeys: string[]
): ExplicitFilterDefinition[] => {
  const definitions: ExplicitFilterDefinition[] = [];
  for (const kbKey of knowledgeBaseKeys) {
    for (const config of knowledgeBaseFilters(kbKey)
      .userDefinedExplicitFilters) {
      const known = definitions.find((d) => d.config.key === config.key);
      if (!known) {
        definitions.push({ config, knowledgeBaseKeys: [kbKey] });
      } else if (!known.knowledgeBaseKeys.includes(kbKey)) {
        known.knowledgeBaseKeys.push(kbKey);
      }
    }
  }
  return definitions;
};

// The metadata keys a filter tests
const filterAttributeKeys = (filter: RetrievalFilter): string[] =>
  Object.values(filter).flatMap((operand: unknown) => {
    if (Array.isArray(operand)) {
      return operand.flatMap((nested) =>
        filterAttributeKeys(nested as RetrievalFilter)
      );
    }
    if (typeof operand === 'object' && operand !== null && 'key' in operand) {
      return [String((operand as { key: unknown }).key)];
    }
    return [];
  });

/**
 * The filters the user picked that apply to a knowledge base: those on
 * metadata keys it defines a filter for. Another knowledge base's filter
 * would match none of its documents.
 */
export const userFiltersForKnowledgeBase = (
  key: string,
  filters: RetrievalFilter[]
): RetrievalFilter[] => {
  const defined = knowledgeBaseFilters(key).userDefinedExplicitFilters.map(
    (config) => config.key
  );
  return filters.filter((filter) => {
    const keys = filterAttributeKeys(filter);
    return keys.length > 0 && keys.every((k) => defined.includes(k));
  });
};
