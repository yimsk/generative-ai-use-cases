import { test } from '@e2e-dev/web';
import { credentials, expect } from 'e2e';

test.setup(
  'sign in as the test user',
  { sessions: ['genu'] },
  async ({ app, screen, session }) => {
    const user = credentials.user('genu');

    await app.open('/');
    await screen.getByRole('textbox', 'Username').fill(user.username);
    await screen.getByLabel('Password').fill(user.password);
    await screen.getByRole('button', 'Sign in').tap();

    await expect(screen.getByRole('link', 'Chat')).toBeVisible();
    await session.save('genu');
  }
);
