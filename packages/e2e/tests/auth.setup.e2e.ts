import { test } from '@e2e-dev/web';
import { credentials, expect } from 'e2e';

test.setup(
  'sign in as the test user',
  { sessions: ['genu'] },
  async ({ app, browser, session }) => {
    const user = credentials.user('genu');

    // The sign-in form is filled by the attributes of the Amplify
    // Authenticator, which are the same in every language. This step is not
    // an `agent.act`: what appears after signing in is the menu, which
    // differs by the features an environment has enabled, so a recording of
    // this step would only replay on the environment it was made on.
    await app.open('/');
    await browser.locator('input[name="username"]').fill(user.username);
    await browser.locator('input[name="password"]').fill(user.password);
    await browser.locator('button[type="submit"]').tap();

    // The sign-in form is gone and the app is shown.
    await expect(browser.locator('input[name="password"]')).toBeHidden({
      timeout: 60_000,
    });
    await expect(browser.locator('main')).toBeVisible();
    await session.save('genu');
  }
);
