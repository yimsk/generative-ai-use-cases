import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The filters the RAG chat offers with additional knowledge bases: the
// global ones, and team's own instead of them
vi.mock('../../../common/src/custom/rag-knowledge-base', () => ({
  getDynamicFilters: () => [],
  implicitFilters: [],
  hiddenStaticExplicitFilters: [],
  userDefinedExplicitFilters: [
    { key: 'category', type: 'STRING', description: 'Category' },
    { key: 'year', type: 'NUMBER', description: 'Year' },
  ],
  perKnowledgeBaseFilters: {
    team: {
      userDefinedExplicitFilters: [
        { key: 'year', type: 'NUMBER', description: 'Year' },
        { key: 'team', type: 'STRING', description: 'Team' },
      ],
    },
    open: {},
  },
}));

import { selectableFilterDefinitions } from '../../src/utils/knowledgeBases';

const offered = (selected: string[]) =>
  selectableFilterDefinitions(selected).map((d) => [
    d.config.key,
    d.knowledgeBaseKeys,
  ]);

describe('filters of the selected knowledge bases', () => {
  beforeEach(() => {
    vi.stubEnv(
      'VITE_APP_RAG_KNOWLEDGE_BASE_ADDITIONAL',
      JSON.stringify(
        ['laws', 'team', 'open'].map((key) => ({
          key,
          label: key,
          description: key,
          storageType: 's3vectors',
        }))
      )
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('offers each filter once, with the knowledge bases that define it', () => {
    expect(offered(['default', 'laws', 'team', 'open'])).toEqual([
      ['category', ['default', 'laws']],
      ['year', ['default', 'laws', 'team']],
      ['team', ['team']],
    ]);
  });

  it('offers only the filters of the selected ones', () => {
    expect(offered(['team'])).toEqual([
      ['year', ['team']],
      ['team', ['team']],
    ]);
    expect(offered(['open'])).toEqual([]);
  });

  it('keeps the place of each filter whatever is selected', () => {
    const all = selectableFilterDefinitions(['default', 'laws', 'team']);
    const some = selectableFilterDefinitions(['team']);
    for (const definition of some) {
      expect(all[definition.index].config.key).toBe(definition.config.key);
    }
  });
});
