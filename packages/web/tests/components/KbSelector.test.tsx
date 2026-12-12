import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import KbSelector from '../../src/components/KbSelector';
import { parseKnowledgeBaseInfo } from '../../src/utils/knowledgeBases';

const knowledgeBases = [
  { key: 'kb1', label: 'Laws', description: 'Laws and guidelines' },
  { key: 'kb2', label: 'Team', description: 'Team procedures' },
];

const selector = (selected: string[]) => {
  const onChange = vi.fn();
  render(
    <KbSelector
      selected={selected}
      onChange={onChange}
      knowledgeBases={knowledgeBases}
    />
  );
  return onChange;
};

describe('KbSelector', () => {
  it('lists the default knowledge base first, then the others with their descriptions', () => {
    selector(['default', 'kb1', 'kb2']);
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    expect(screen.getByLabelText('rag.default_knowledge_base')).toBe(boxes[0]);
    expect(screen.getByLabelText('Laws')).toBe(boxes[1]);
    expect(screen.getByText('Team procedures')).toBeTruthy();
  });

  it('turns one off and on again, in the listed order', () => {
    const onChange = selector(['default', 'kb2']);
    fireEvent.click(screen.getByLabelText('Team'));
    expect(onChange).toHaveBeenLastCalledWith(['default']);
    fireEvent.click(screen.getByLabelText('Laws'));
    expect(onChange).toHaveBeenLastCalledWith(['default', 'kb1', 'kb2']);
  });

  it('keeps the last selected one', () => {
    const onChange = selector(['kb1']);
    const last = screen.getByLabelText('Laws') as HTMLInputElement;
    expect(last.disabled).toBe(true);
    fireEvent.click(last);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('parseKnowledgeBaseInfo', () => {
  it('reads the list and ignores anything else', () => {
    expect(parseKnowledgeBaseInfo(JSON.stringify(knowledgeBases))).toEqual(
      knowledgeBases
    );
    expect(parseKnowledgeBaseInfo(undefined)).toEqual([]);
    expect(parseKnowledgeBaseInfo('not json')).toEqual([]);
    expect(parseKnowledgeBaseInfo(JSON.stringify([{ key: 'kb1' }]))).toEqual(
      []
    );
  });
});
