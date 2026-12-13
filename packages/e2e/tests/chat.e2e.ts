import { test } from '@e2e-dev/web';
import { sendAndExpectReply } from '../support/chat.ts';

test(
  'chat: send a message and get a reply',
  { session: 'genu' },
  async ({ browser, agent }) => {
    // Wait for the page's own requests (the chat history in the sidebar) to
    // finish, so that what loads late is not recorded as a result of the step.
    await browser.goto('/chat', { waitUntil: 'networkidle' });
    await sendAndExpectReply(
      { agent, browser },
      'Say hello in one short sentence.'
    );
  }
);
