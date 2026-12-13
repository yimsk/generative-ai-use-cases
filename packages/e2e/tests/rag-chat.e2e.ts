import { test } from '@e2e-dev/web';
import { sendAndExpectReply } from '../support/chat.ts';

test(
  'RAG chat (Knowledge Base): send a message and get a reply',
  { session: 'genu' },
  async ({ browser, agent }) => {
    // setup-env.sh exports the stack output RagKnowledgeBaseEnabled as this variable.
    test.skip(
      process.env.VITE_APP_RAG_KNOWLEDGE_BASE_ENABLED !== 'true',
      'The environment has no Knowledge Base (RagKnowledgeBaseEnabled is not true)'
    );

    // Wait for the page's own requests (the chat history in the sidebar) to
    // finish, so that what loads late is not recorded as a result of the step.
    await browser.goto('/rag-knowledge-base', { waitUntil: 'networkidle' });
    await sendAndExpectReply({ agent, browser }, 'What is this application?');
  }
);
