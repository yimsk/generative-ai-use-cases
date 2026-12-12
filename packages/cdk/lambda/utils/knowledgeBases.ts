import {
  ImplicitFilterConfiguration,
  KnowledgeBaseRetrievalResult,
  RerankCommand,
  RetrievalFilter,
  RetrieveCommand,
} from '@aws-sdk/client-bedrock-agent-runtime';
import {
  AdditionalKnowledgeBase,
  KnowledgeBaseStorageType,
} from 'generative-ai-use-cases';
import { DEFAULT_KNOWLEDGE_BASE_KEY } from '@generative-ai-use-cases/common';
import { initBedrockAgentRuntimeClient } from './bedrockClient';
import { knowledgeBaseRetrievalConfiguration } from './knowledgeBaseRetrieval';

/**
 * The knowledge bases of this deployment: the primary one (KNOWLEDGE_BASE_ID,
 * key `default`) and the additional ones (KNOWLEDGE_BASE_ADDITIONAL, by the
 * key of their entry in ragKnowledgeBaseAdditional). Each has its own
 * storage type, which decides how it is searched.
 */

export type KnowledgeBaseEntry = {
  key: string;
  label: string;
  description: string;
  knowledgeBaseId: string;
  storageType: KnowledgeBaseStorageType;
};

// Name of the primary knowledge base in footnotes and for agents. The browser
// shows its own translated name.
export const DEFAULT_KNOWLEDGE_BASE_LABEL = 'Default';
export const DEFAULT_KNOWLEDGE_BASE_DESCRIPTION =
  'The default knowledge base of this deployment';

// Most passages the RAG chat gives the model from several knowledge bases
export const MULTI_KNOWLEDGE_BASE_MAX_RESULTS = 10;
// Passages the RAG chat retrieves from each knowledge base for each query
export const MULTI_KNOWLEDGE_BASE_RESULTS_PER_KNOWLEDGE_BASE = 5;

const STORAGE_TYPES: KnowledgeBaseStorageType[] = [
  'opensearch',
  's3vectors',
  'managed',
];

const isStorageType = (value: unknown): value is KnowledgeBaseStorageType =>
  STORAGE_TYPES.includes(value as KnowledgeBaseStorageType);

/**
 * The storage type of the primary knowledge base. KNOWLEDGE_BASE_STORAGE_TYPE
 * names it where the function has it; otherwise KNOWLEDGE_BASE_MANAGED and
 * KNOWLEDGE_BASE_HYBRID_SEARCH tell it. When neither tells OpenSearch from S3
 * Vectors, it is searched as S3 Vectors (no hybrid search), which works on
 * both.
 */
const primaryStorageType = (): KnowledgeBaseStorageType => {
  const named = process.env.KNOWLEDGE_BASE_STORAGE_TYPE;
  if (isStorageType(named)) return named;
  if (process.env.KNOWLEDGE_BASE_MANAGED === 'true') return 'managed';
  if (process.env.KNOWLEDGE_BASE_HYBRID_SEARCH === 'true') return 'opensearch';
  return 's3vectors';
};

const additionalKnowledgeBases = (): AdditionalKnowledgeBase[] => {
  try {
    const parsed = JSON.parse(process.env.KNOWLEDGE_BASE_ADDITIONAL || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/** All knowledge bases, the primary one first */
export const configuredKnowledgeBases = (): KnowledgeBaseEntry[] => [
  {
    key: DEFAULT_KNOWLEDGE_BASE_KEY,
    label: DEFAULT_KNOWLEDGE_BASE_LABEL,
    description: DEFAULT_KNOWLEDGE_BASE_DESCRIPTION,
    knowledgeBaseId: process.env.KNOWLEDGE_BASE_ID ?? '',
    storageType: primaryStorageType(),
  },
  ...additionalKnowledgeBases().map(
    ({ key, label, description, knowledgeBaseId, storageType }) => ({
      key,
      label,
      description,
      knowledgeBaseId,
      storageType: isStorageType(storageType) ? storageType : 's3vectors',
    })
  ),
];

export const hasAdditionalKnowledgeBases = (): boolean =>
  additionalKnowledgeBases().length > 0;

/** The knowledge base with the key; the primary one when there is none */
export const knowledgeBaseOfKey = (
  key: string | undefined
): KnowledgeBaseEntry => {
  const all = configuredKnowledgeBases();
  return all.find((kb) => kb.key === key) ?? all[0];
};

/**
 * The knowledge bases a request selected. No selection is the primary one;
 * unknown keys are dropped, and when none is left the primary one is used.
 */
export const selectKnowledgeBases = (
  keys: string[] | undefined
): KnowledgeBaseEntry[] => {
  const all = configuredKnowledgeBases();
  const selected = keys ? all.filter((kb) => keys.includes(kb.key)) : [];
  return selected.length > 0 ? selected : [all[0]];
};

/** A passage with the knowledge base it came from */
export type KnowledgeBasePassage = KnowledgeBaseRetrievalResult & {
  knowledgeBase: Pick<KnowledgeBaseEntry, 'key' | 'label' | 'storageType'>;
};

/**
 * The page of a passage. A managed knowledge base names its reserved
 * metadata with an underscore prefix.
 */
export const passagePageNumber = (
  passage: KnowledgeBaseRetrievalResult,
  storageType: KnowledgeBaseStorageType
): string | undefined => {
  const page =
    passage.metadata?.[
      storageType === 'managed'
        ? '_excerpt_page_number'
        : 'x-amz-bedrock-kb-document-page-number'
    ];
  return page === undefined || page === null ? undefined : String(page);
};

// A managed knowledge base may give the source only in its metadata; it is
// put in the location, where the footnotes and downloads look for it
const withLocation = (
  result: KnowledgeBaseRetrievalResult,
  storageType: KnowledgeBaseStorageType
): KnowledgeBaseRetrievalResult => {
  const sourceUri = result.metadata?.['_source_uri'];
  if (
    storageType !== 'managed' ||
    result.location?.s3Location?.uri ||
    result.location?.webLocation?.url ||
    typeof sourceUri !== 'string'
  ) {
    return result;
  }
  return {
    ...result,
    location: { type: 'S3', s3Location: { uri: sourceUri } },
  };
};

export type MultiRetrieveOptions = {
  // The queries to search each knowledge base with
  queries: string[];
  // Passages retrieved from each knowledge base for each query
  numberOfResults: number;
  // Most passages returned after merging
  maxResults: number;
  // The filters of each knowledge base
  filterOf?: (kb: KnowledgeBaseEntry) => RetrievalFilter | undefined;
  implicitFilterConfigurationOf?: (
    kb: KnowledgeBaseEntry
  ) => ImplicitFilterConfiguration | undefined;
  // Rerank the merged passages against rerankQuery with this model
  rerankingModelArn?: string;
  rerankQuery?: string;
  region: string;
};

// The same passage found by two queries is kept once
const passageIdentity = (passage: KnowledgeBaseRetrievalResult): string =>
  JSON.stringify([
    passage.location?.s3Location?.uri ?? passage.location?.webLocation?.url,
    passage.content?.text,
  ]);

/**
 * Take lists in turns: the first of each, then the second of each, and so
 * on. Each list keeps its own order.
 */
export const interleave = <T>(lists: T[][]): T[] => {
  const merged: T[] = [];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let rank = 0; rank < longest; rank++) {
    for (const list of lists) {
      if (rank < list.length) merged.push(list[rank]);
    }
  }
  return merged;
};

/**
 * Retrieve from each knowledge base with each query at once, each in the
 * way its storage type takes and with its own filters, then merge the
 * passages. Scores of different knowledge bases are not comparable, so
 * without a reranking model the passages are interleaved: the best of each
 * knowledge base first, in turns, each in its own order.
 */
export const retrieveFromKnowledgeBases = async (
  knowledgeBases: KnowledgeBaseEntry[],
  options: MultiRetrieveOptions
): Promise<KnowledgeBasePassage[]> => {
  const client = await initBedrockAgentRuntimeClient({
    region: options.region,
  });

  const perKnowledgeBase = await Promise.all(
    knowledgeBases.map(async (kb) => {
      const managed = kb.storageType === 'managed';
      const perQuery = await Promise.all(
        options.queries.map(async (query) => {
          const res = await client.send(
            new RetrieveCommand({
              knowledgeBaseId: kb.knowledgeBaseId,
              retrievalQuery: { text: query },
              retrievalConfiguration: knowledgeBaseRetrievalConfiguration(
                {
                  numberOfResults: options.numberOfResults,
                  filter: options.filterOf?.(kb),
                  implicitFilterConfiguration:
                    options.implicitFilterConfigurationOf?.(kb),
                  // Hybrid search is an option of OpenSearch Serverless
                  hybridSearch: kb.storageType === 'opensearch',
                },
                managed
              ),
            })
          );
          return (res.retrievalResults ?? []).map(
            (result): KnowledgeBasePassage => ({
              ...withLocation(result, kb.storageType),
              knowledgeBase: {
                key: kb.key,
                label: kb.label,
                storageType: kb.storageType,
              },
            })
          );
        })
      );
      // The passages of the queries in turns, each once
      const seen = new Set<string>();
      return interleave(perQuery).filter((passage) => {
        const identity = passageIdentity(passage);
        if (seen.has(identity)) return false;
        seen.add(identity);
        return true;
      });
    })
  );
  const passages = perKnowledgeBase.flat();
  if (passages.length === 0) return [];

  if (options.rerankingModelArn) {
    const res = await client.send(
      new RerankCommand({
        queries: [
          {
            type: 'TEXT',
            textQuery: { text: options.rerankQuery ?? options.queries[0] },
          },
        ],
        sources: passages.map((passage) => ({
          type: 'INLINE',
          inlineDocumentSource: {
            type: 'TEXT',
            textDocument: { text: passage.content?.text ?? '' },
          },
        })),
        rerankingConfiguration: {
          type: 'BEDROCK_RERANKING_MODEL',
          bedrockRerankingConfiguration: {
            numberOfResults: Math.min(options.maxResults, passages.length),
            modelConfiguration: { modelArn: options.rerankingModelArn },
          },
        },
      })
    );
    return (res.results ?? [])
      .flatMap((result) => {
        const passage = passages[result.index ?? -1];
        return passage ? [{ ...passage, score: result.relevanceScore }] : [];
      })
      .slice(0, options.maxResults);
  }

  return interleave(perKnowledgeBase).slice(0, options.maxResults);
};
