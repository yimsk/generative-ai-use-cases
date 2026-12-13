import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

// e2e sends anonymous usage data unless it is told not to. `npm run e2e:web`
// sets this variable before e2e starts, so nothing is sent. This line is for
// an `npx e2e` started here directly, and it only takes effect once e2e has
// read this file: set the variable in the shell to send nothing at all.
process.env.E2E_TELEMETRY_DISABLED ??= '1';

// The tests sign in on the username and password form, which an environment
// with SAML authentication does not have. setup-env.sh exports the stack
// output SamlAuthEnabled as this variable.
if (process.env.VITE_APP_SAMLAUTH_ENABLED === 'true') {
  throw new Error(
    'The browser tests sign in with a username and a password. An environment with SAML authentication (samlAuthEnabled) is not supported.'
  );
}

// e2e reports an empty value by the name of its own setting, not by the name
// of the variable, so the variable is named here.
for (const name of ['WEB_URL', 'COGNITO_EMAIL', 'COGNITO_PASSWORD']) {
  if (!process.env[name]) {
    throw new Error(
      `The environment variable ${name} is not set. See "End-to-End Tests" in docs/en/DEVELOPMENT.md.`
    );
  }
}

// The environment under test and the test user come from environment variables.
// `npm run e2e:web --env=<env>` sets WEB_URL from the CloudFormation outputs
// (see setup-env.sh). COGNITO_EMAIL and COGNITO_PASSWORD are the same
// variables that `npm run e2e:api` reads.
const webUrl = process.env.WEB_URL ?? '';

// The model that drives the app for `agent.act` steps without a recording and
// judges `agent.waitFor` / `agent.assert`. It is called on Amazon Bedrock with
// the AWS credentials of the shell, in the model region of the environment.
const bedrock = createAmazonBedrock({
  region:
    process.env.E2E_MODEL_REGION ||
    process.env.VITE_APP_MODEL_REGION ||
    'us-east-1',
  credentialProvider: fromNodeProviderChain(),
});
const model = bedrock(
  process.env.E2E_MODEL_ID || 'global.anthropic.claude-haiku-5-5'
);

// The UI language follows the browser language, and a recording names the
// controls in that language. Each target fixes one language and keeps its own
// recordings, so a recording made on one machine replays on another.
// `npm run e2e:web` runs `chromium`; `--target=chromium-ja` runs the Japanese UI.
// The identity and the environment label are part of the key of a recording.
// They are fixed, so that the recordings replay on any deployed environment
// and on a local `npm run web:devw`. `environment` is only a label of e2e: it
// says nothing about the environment under test and guards nothing.
const app = {
  url: webUrl,
  identity: 'generative-ai-use-cases',
  environment: 'test' as const,
};

export default {
  projectId: 'generative-ai-use-cases-e2e',
  targets: [
    { name: 'chromium', engine: web({ locale: 'en-US' }), app },
    { name: 'chromium-ja', engine: web({ locale: 'ja' }), app },
    { name: 'chromium-ko', engine: web({ locale: 'ko' }), app },
  ],
  agents: {
    default: {
      model,
      context:
        'The app is a generative AI chat application. A chat screen has a message box at the bottom; a sent message is shown in the conversation and the assistant streams its reply below it. While a reply is being generated, the button that starts the conversation over is disabled; it is enabled again when the reply is complete. The send button is disabled whenever the message box is empty, which says nothing about a reply.',
    },
  },
  credentials: {
    genu: {
      username: process.env.COGNITO_EMAIL ?? '',
      password: process.env.COGNITO_PASSWORD ?? '',
    },
  },
  // GenU shows the email address of the signed-in user on the screen. As a
  // secret, it is replaced by its name in the text of the screen that the
  // model of the tests reads (not in a screenshot the model takes).
  secrets: { 'genu-username': process.env.COGNITO_EMAIL ?? '' },
  // Model streaming takes a while on a deployed environment.
  timeout: 180_000,
  workers: 1,
} satisfies E2EConfig;
