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

/** Where a knowledge base keeps its vectors (`ragKnowledgeBaseStorageType`) */
export type KnowledgeBaseStorageType = 'opensearch' | 's3vectors' | 'managed';

/**
 * A knowledge base the RAG chat and Agent Builder agents can search, as the
 * browser and the agents see it (no ids). The primary knowledge base has the
 * key `default`; the additional ones the `key` of their entry in
 * `ragKnowledgeBaseAdditional`.
 */
export type KnowledgeBaseInfo = {
  key: string;
  label: string;
  description: string;
  storageType: KnowledgeBaseStorageType;
};

/** An additional knowledge base, as the Lambda functions see it. */
export type AdditionalKnowledgeBase = KnowledgeBaseInfo & {
  knowledgeBaseId: string;
};
