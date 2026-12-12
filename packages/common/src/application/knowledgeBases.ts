/**
 * The key of the primary knowledge base (`ragKnowledgeBaseId` or the one
 * GenU creates). Additional knowledge bases are `kb1`, `kb2`, ... by their
 * position in `ragKnowledgeBaseAdditional`.
 */
export const DEFAULT_KNOWLEDGE_BASE_KEY = 'default';

/** The key of the additional knowledge base at a 0-based position */
export const additionalKnowledgeBaseKey = (index: number): string =>
  `kb${index + 1}`;
