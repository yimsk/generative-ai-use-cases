import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { sendAndExpectReply } from '../support/chat.ts';

test(
  'chat: send a message and get a reply',
  { session: 'genu' },
  async ({ app, screen, browser }) => {
    await app.open('/chat');
    await sendAndExpectReply(
      { screen, browser },
      'Say hello in one short sentence.'
    );

    // The token usage is shown under a reply when the model has finished it.
    await expect(screen.getByRole('image', 'Output tokens')).toBeVisible();
  }
);
