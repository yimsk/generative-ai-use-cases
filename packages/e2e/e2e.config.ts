import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';

// The environment under test and the test user come from environment variables.
// `npm run e2e --env=<env>` sets WEB_URL from the CloudFormation outputs
// (see setup-env.sh). COGNITO_EMAIL and COGNITO_PASSWORD are the same
// variables that `npm run cdk:test:e2e` reads.
const webUrl = process.env.WEB_URL ?? '';

export default {
  projectId: 'generative-ai-use-cases-e2e',
  targets: [
    {
      name: 'chromium',
      // The UI language follows the browser language. Fix it to English so the
      // locators below do not depend on the language of the machine that runs the tests.
      engine: web({ locale: 'en-US' }),
      app: { url: webUrl },
    },
  ],
  credentials: {
    genu: {
      username: process.env.COGNITO_EMAIL ?? '',
      password: process.env.COGNITO_PASSWORD ?? '',
    },
  },
  // Model streaming takes a while on a deployed environment.
  timeout: 180_000,
  workers: 1,
} satisfies E2EConfig;
