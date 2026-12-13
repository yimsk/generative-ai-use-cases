import {
  KnowledgeBaseInfo,
  KnowledgeBaseStorageType,
} from 'generative-ai-use-cases';
import {
  DEFAULT_KNOWLEDGE_BASE_KEY,
  ExplicitFilterDefinition,
  explicitFilterDefinitions,
} from '@generative-ai-use-cases/common';

const STORAGE_TYPES: KnowledgeBaseStorageType[] = [
  'opensearch',
  's3vectors',
  'managed',
];

const isKnowledgeBaseInfo = (value: unknown): value is KnowledgeBaseInfo => {
  if (typeof value !== 'object' || value === null) return false;
  const { key, label, description, storageType } = value as Record<
    string,
    unknown
  >;
  return (
    typeof key === 'string' &&
    typeof label === 'string' &&
    typeof description === 'string' &&
    STORAGE_TYPES.includes(storageType as KnowledgeBaseStorageType)
  );
};

/** The additional knowledge bases in a JSON list; anything else is none */
export const parseKnowledgeBaseInfo = (
  raw: string | undefined
): KnowledgeBaseInfo[] => {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isKnowledgeBaseInfo) : [];
  } catch {
    return [];
  }
};

/** The additional knowledge bases of this deployment (ragKnowledgeBaseAdditional) */
export const additionalKnowledgeBases = (): KnowledgeBaseInfo[] =>
  parseKnowledgeBaseInfo(
    import.meta.env.VITE_APP_RAG_KNOWLEDGE_BASE_ADDITIONAL
  );

export const hasAdditionalKnowledgeBases = (): boolean =>
  additionalKnowledgeBases().length > 0;

/** The keys of all knowledge bases, the primary one first */
export const allKnowledgeBaseKeys = (): string[] => [
  DEFAULT_KNOWLEDGE_BASE_KEY,
  ...additionalKnowledgeBases().map((kb) => kb.key),
];

/** The storage type of the knowledge base with the key */
export const knowledgeBaseStorageType = (
  key: string
): KnowledgeBaseStorageType | undefined =>
  key === DEFAULT_KNOWLEDGE_BASE_KEY
    ? (import.meta.env.VITE_APP_RAG_KNOWLEDGE_BASE_STORAGE_TYPE as
        | KnowledgeBaseStorageType
        | undefined)
    : additionalKnowledgeBases().find((kb) => kb.key === key)?.storageType;

/**
 * The filters the user may pick in the knowledge bases that are selected:
 * those that one of them defines. `index` is the position of the filter in
 * the filters of all knowledge bases, where the page keeps its value.
 */
export const selectableFilterDefinitions = (
  selectedKeys: string[]
): (ExplicitFilterDefinition & { index: number })[] =>
  explicitFilterDefinitions(allKnowledgeBaseKeys())
    .map((definition, index) => ({
      ...definition,
      index,
      knowledgeBaseKeys: definition.knowledgeBaseKeys.filter((key) =>
        selectedKeys.includes(key)
      ),
    }))
    .filter((definition) => definition.knowledgeBaseKeys.length > 0);
