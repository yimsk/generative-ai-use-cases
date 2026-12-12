import React from 'react';
import { useTranslation } from 'react-i18next';
import { KnowledgeBaseInfo } from 'generative-ai-use-cases';
import { DEFAULT_KNOWLEDGE_BASE_KEY } from '@generative-ai-use-cases/common';
import { BaseProps } from '../@types/common';
import { additionalKnowledgeBases } from '../utils/knowledgeBases';

type Props = BaseProps & {
  // Keys of the selected knowledge bases
  selected: string[];
  onChange: (keys: string[]) => void;
  // The additional knowledge bases; the primary one is always listed first
  knowledgeBases?: KnowledgeBaseInfo[];
  // Makes the ids of the checkboxes unique on the page
  idPrefix?: string;
};

/**
 * Checkboxes to pick the knowledge bases to search. The last selected one
 * cannot be cleared, so at least one is always searched.
 */
const KbSelector: React.FC<Props> = ({
  selected,
  onChange,
  knowledgeBases,
  idPrefix = 'knowledge-base',
  className,
}) => {
  const { t } = useTranslation();
  const all: Pick<KnowledgeBaseInfo, 'key' | 'label' | 'description'>[] = [
    {
      key: DEFAULT_KNOWLEDGE_BASE_KEY,
      label: t('rag.default_knowledge_base'),
      description: t('rag.default_knowledge_base_description'),
    },
    ...(knowledgeBases ?? additionalKnowledgeBases()),
  ];

  const toggle = (key: string, checked: boolean) => {
    const next = checked
      ? all.map((kb) => kb.key).filter((k) => k === key || selected.includes(k))
      : selected.filter((k) => k !== key);
    if (next.length > 0) onChange(next);
  };

  return (
    <div className={`${className ?? ''} flex flex-col gap-2`}>
      {all.map((kb) => {
        const id = `${idPrefix}-${kb.key}`;
        const checked = selected.includes(kb.key);
        return (
          <div key={kb.key} className="flex items-start space-x-3">
            <input
              type="checkbox"
              id={id}
              checked={checked}
              disabled={checked && selected.length === 1}
              onChange={(e) => toggle(kb.key, e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <div className="flex-1">
              <label
                htmlFor={id}
                className="block cursor-pointer text-sm font-medium text-gray-700">
                {kb.label}
              </label>
              {kb.description && (
                <p className="mt-1 text-xs text-gray-500">{kb.description}</p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default KbSelector;
