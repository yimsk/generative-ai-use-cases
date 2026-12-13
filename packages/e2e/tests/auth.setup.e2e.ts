import { test } from '@e2e-dev/web';
import { credentials, secrets } from 'e2e';

test.setup(
  'sign in as the test user',
  { sessions: ['genu'] },
  async ({ app, agent, session }) => {
    await app.open('/');
    // Both values are secrets: the model and the recording get their names,
    // never their values.
    await agent.act(
      'Sign in with the username {username} and the password {password}.',
      {
        params: {
          username: secrets.get('genu-username'),
          password: credentials.user('genu').password,
        },
      }
    );

    await agent.waitFor(
      'The user is signed in: the application is shown instead of the sign-in form.',
      { timeout: 60_000 }
    );
    await session.save('genu');
  }
);
