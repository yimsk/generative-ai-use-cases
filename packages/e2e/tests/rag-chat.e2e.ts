import { test } from '@e2e-dev/web';
import { sendAndExpectReply } from '../support/chat.ts';

test(
  'RAG chat (Knowledge Base): send a message and get a reply',
  { session: 'genu' },
  async ({ app, screen, browser }) => {
    // setup-env.sh exports the stack output RagKnowledgeBaseEnabled as this variable.
    test.skip(
      process.env.VITE_APP_RAG_KNOWLEDGE_BASE_ENABLED !== 'true',
      'The environment has no Knowledge Base (RagKnowledgeBaseEnabled is not true)'
    );

    await app.open('/rag-knowledge-base');
    await sendAndExpectReply({ screen, browser }, 'What is this application?');
  }
);
