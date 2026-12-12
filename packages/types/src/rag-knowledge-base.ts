export type ExplicitFilterConfiguration = {
  key: string;
  type: 'STRING' | 'NUMBER' | 'BOOLEAN' | 'STRING_LIST';
  defaultValue?: string | number | boolean | string[];
  // STRING or STRINGLIST
  options?: { value: string; label: string }[];
  // NUMBER
  range?: {
    min?: number;
    max?: number;
  };
  description: string;
};

/**
 * A knowledge base the RAG chat and Agent Builder agents can search, as the
 * browser and the agents see it (no ids). The primary knowledge base has the
 * key `default`; the additional ones `kb1`, `kb2`, ... by their position in
 * `ragKnowledgeBaseAdditional`.
 */
export type KnowledgeBaseInfo = {
  key: string;
  label: string;
  description: string;
};

/** An additional knowledge base, as the Lambda functions see it. */
export type AdditionalKnowledgeBase = KnowledgeBaseInfo & {
  knowledgeBaseId: string;
};
