import {
  ImplicitFilterConfiguration,
  KnowledgeBaseRetrievalResult,
  RerankCommand,
  RetrievalFilter,
  RetrieveCommand,
} from '@aws-sdk/client-bedrock-agent-runtime';
import { AdditionalKnowledgeBase } from 'generative-ai-use-cases';
import { DEFAULT_KNOWLEDGE_BASE_KEY } from '@generative-ai-use-cases/common';
import { initBedrockAgentRuntimeClient } from './bedrockClient';
import { knowledgeBaseRetrievalConfiguration } from './knowledgeBaseRetrieval';

/**
 * The knowledge bases of this deployment: the primary one (KNOWLEDGE_BASE_ID,
 * key `default`) and the additional ones (KNOWLEDGE_BASE_ADDITIONAL, keys
 * `kb1`, `kb2`, ...). The same filters apply to all of them.
 */

export type KnowledgeBaseEntry = {
  key: string;
  label: string;
  description: string;
  knowledgeBaseId: string;
};

// Name of the primary knowledge base in footnotes and for agents. The browser
// shows its own translated name.
export const DEFAULT_KNOWLEDGE_BASE_LABEL = 'Default';
export const DEFAULT_KNOWLEDGE_BASE_DESCRIPTION =
  'The default knowledge base of this deployment';

// Most passages the RAG chat gives the model from several knowledge bases
export const MULTI_KNOWLEDGE_BASE_MAX_RESULTS = 10;
// Passages the RAG chat retrieves from each knowledge base before merging
export const MULTI_KNOWLEDGE_BASE_RESULTS_PER_KNOWLEDGE_BASE = 5;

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
  },
  ...additionalKnowledgeBases().map(
    ({ key, label, description, knowledgeBaseId }) => ({
      key,
      label,
      description,
      knowledgeBaseId,
    })
  ),
];

export const hasAdditionalKnowledgeBases = (): boolean =>
  additionalKnowledgeBases().length > 0;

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
  knowledgeBase: { key: string; label: string };
};

export type MultiRetrieveOptions = {
  query: string;
  // Passages retrieved from each knowledge base
  numberOfResults: number;
  // Most passages returned after merging
  maxResults: number;
  filter?: RetrievalFilter;
  implicitFilterConfiguration?: ImplicitFilterConfiguration;
  hybridSearch?: boolean;
  // Rerank the merged passages with this model; without it they are
  // ordered by their scores
  rerankingModelArn?: string;
  region: string;
};

/**
 * Retrieve from each knowledge base at once with the same filters, then
 * merge the passages. Scores of different knowledge bases are only roughly
 * comparable, so a reranking model orders them when one is configured.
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
      const res = await client.send(
        new RetrieveCommand({
          knowledgeBaseId: kb.knowledgeBaseId,
          retrievalQuery: { text: options.query },
          retrievalConfiguration: knowledgeBaseRetrievalConfiguration({
            numberOfResults: options.numberOfResults,
            filter: options.filter,
            implicitFilterConfiguration: options.implicitFilterConfiguration,
            hybridSearch: options.hybridSearch,
          }),
        })
      );
      return (res.retrievalResults ?? []).map(
        (result): KnowledgeBasePassage => ({
          ...result,
          knowledgeBase: { key: kb.key, label: kb.label },
        })
      );
    })
  );
  const passages = perKnowledgeBase.flat();
  if (passages.length === 0) return [];

  if (options.rerankingModelArn) {
    const res = await client.send(
      new RerankCommand({
        queries: [{ type: 'TEXT', textQuery: { text: options.query } }],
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

  return [...passages]
    .sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity))
    .slice(0, options.maxResults);
};
