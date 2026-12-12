import { KnowledgeBaseInfo } from 'generative-ai-use-cases';
import { DEFAULT_KNOWLEDGE_BASE_KEY } from '@generative-ai-use-cases/common';

const isKnowledgeBaseInfo = (value: unknown): value is KnowledgeBaseInfo => {
  if (typeof value !== 'object' || value === null) return false;
  const { key, label, description } = value as Record<string, unknown>;
  return (
    typeof key === 'string' &&
    typeof label === 'string' &&
    typeof description === 'string'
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
