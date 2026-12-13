import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import KbFilter from '../../src/components/KbFilter';

const category = {
  key: 'category',
  type: 'STRING' as const,
  description: 'Category',
};

// The operators the filter offers, from its operator list
const offeredOperators = (storageTypes: string[]) => {
  render(
    <KbFilter
      filterConfigs={[category]}
      filters={[null]}
      setFilters={() => {}}
      storageTypes={[storageTypes]}
    />
  );
  // The operator list shows the first operator; open it
  fireEvent.click(screen.getByText('equals'));
  return ['equals', 'notEquals', 'listContains', 'startsWith', 'stringContains']
    .filter((op) => screen.queryAllByText(op).length > 0)
    .sort();
};

describe('KbFilter operators', () => {
  it('offers prefix and substring matching for OpenSearch alone', () => {
    expect(offeredOperators(['opensearch'])).toContain('startsWith');
  });

  it('offers only the operators every knowledge base that gets the filter takes', () => {
    expect(offeredOperators(['opensearch', 's3vectors'])).toEqual(
      ['equals', 'listContains', 'notEquals'].sort()
    );
  });
});
