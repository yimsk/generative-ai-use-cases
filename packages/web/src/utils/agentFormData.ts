import { AgentConfiguration } from 'generative-ai-use-cases';
import { DEFAULT_KNOWLEDGE_BASE_KEY } from '@generative-ai-use-cases/common';
import type { AgentFormData } from '../components/agentBuilder/AgentForm';
import {
  allKnowledgeBaseKeys,
  hasAdditionalKnowledgeBases,
} from './knowledgeBases';

// The form's values for an agent; also what "unsaved changes" compares to.
// A saved agent without a choice of knowledge bases searches the default one;
// a new agent starts with all of them.
export const toAgentFormData = (
  agent: Partial<AgentConfiguration>,
  defaultModelId: string
): AgentFormData => ({
  name: agent.name || '',
  description: agent.description || '',
  systemPrompt: agent.systemPrompt || '',
  modelId: agent.modelId || defaultModelId,
  mcpServers: agent.mcpServers || [],
  codeExecutionEnabled: agent.codeExecutionEnabled || false,
  webSearchEnabled: agent.webSearchEnabled || false,
  documentSearchEnabled: agent.documentSearchEnabled || false,
  documentSearchKnowledgeBases:
    agent.documentSearchKnowledgeBases ??
    (agent.agentId ? [DEFAULT_KNOWLEDGE_BASE_KEY] : allKnowledgeBaseKeys()),
  isPublic: agent.isPublic || false,
  tags: agent.tags || [],
});

// The choice of knowledge bases to save and send, only when there is one to
// make (with additional knowledge bases)
export const knowledgeBaseSelection = (
  form: Pick<AgentFormData, 'documentSearchKnowledgeBases'>
): { documentSearchKnowledgeBases?: string[] } =>
  hasAdditionalKnowledgeBases()
    ? { documentSearchKnowledgeBases: form.documentSearchKnowledgeBases }
    : {};
