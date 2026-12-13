## Local Environment Setup Procedure

This explains the procedure for setting up a local environment for developers. Note that even when setting up a local environment, [deployment to AWS](/README.md#deployment) must be completed.

### (Recommended) Users with Unix-based commands (Cloud9, Linux, MacOS, Windows WSL/Bash/Git Bash, etc.)

By executing the following command, necessary environment variables will be dynamically retrieved from CloudFormation Output and the server will be started.
Note that this internally uses the `aws` and `jq` commands, so please install them before execution if they are not already installed.

```bash
npm run web:devw
```

> [!TIP] > [Default profile](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-files.html#cli-configure-files-using-profiles) is used for AWS authentication.
> If you want to use a different profile or access key for authentication, set the environment variables in advance or add them to [setup-env.sh](/setup-env.sh).
>
> ```bash
> export AWS_PROFILE=''
> export AWS_DEFAULT_REGION=''
> ```

> [!TIP]
> If you want to switch and use a different backend environment, change the context.env in cdk.json or specify it as a command line argument like `npm run web:devw --env=dev2`.

> [!IMPORTANT]
> The deployed API only accepts requests from the deployed frontend's origin, so add your local origin to `allowedDevOrigins` and deploy. Without it the browser console shows a CORS error (`No 'Access-Control-Allow-Origin' header is present on the requested resource`) and API calls such as saving the conversation history fail.
>
> ```typescript
> // packages/cdk/parameter.ts
> const envs: Record<string, Partial<StackInput>> = {
>   dev: {
>     allowedDevOrigins: ['http://localhost:5173'],
>   },
> };
> ```
>
> Use the scheme + host (+ port) form; a trailing slash or a path will never match. Leaving this unset is recommended for production environments.

### Windows Users

For Windows users, we have prepared a PowerShell script `web_devw_win.ps1` to set up the development environment, which can be launched with `web:devww` (with one extra `w`). This script is similar to `setup-env.sh` but adapted for PowerShell, requiring the `aws` command but not `jq`.

```bash
npm run web:devww
```

If executed successfully, it will start at http://localhost:5173, so please try accessing it from your browser. AWS profiles can be specified with `-profile`, but when specifying arguments on Windows, please enclose `--` in single quotes like `npm run web:devww '--' -profile dev`. This is a known issue with `npm` ([Issue 3136](https://github.com/npm/cli/issues/3136#issuecomment-2632044780)).

### Other Users

It is also possible to set environment variables manually. However, due to the large number of variables, the `npm run web:devw` method described above is generally recommended.
If setting manually, create an `.env` file at `/packages/web/.env` and set the environment variables as follows:

```bash
VITE_APP_API_ENDPOINT=https://xxxxxxxxxx.execute-api.ap-northeast-1.amazonaws.com/api/
VITE_APP_REGION=ap-northeast-1
### Remaining variables omitted ###
```

For the necessary environment variables and their values, please refer to [`setup-env.sh`](/setup-env.sh) and the CloudFormation Output values (in the management console).
Once the environment variables are set, run the following command:

```bash
npm run web:dev
```

If executed successfully, it will start at http://localhost:5173, so please try accessing it from your browser.

## Linting and Code Style

This project uses **ESLint** and **Prettier** to enforce code quality and consistent style.

### ESLint Configuration

- **Config files**: ESLint configurations are located in each package directory:
  - `packages/web/.eslintrc.cjs` (Frontend)
  - `packages/cdk/.eslintrc.cjs` (CDK/Infrastructure)
  - `browser-extension/.eslintrc.json` (Browser Extension)
- **Base rules**: We extend commonly used configs:
  - `eslint:recommended`
  - `plugin:@typescript-eslint/recommended`
  - `plugin:react-hooks/recommended` (for React code)
  - `plugin:tailwindcss/recommended` (for frontend)
- **Key rules enforced**:
  - Unused imports/variables
  - React Hooks rules (e.g., `exhaustive-deps`)
  - Japanese string detection (i18n compliance)
  - YAML formatting and key sorting

### Running ESLint

Before committing, run:

```bash
npm run lint
```

To automatically fix issues:

```bash
npm run web:lint:fix  # For frontend code
```

### Pre-commit Hook

This repository uses [Husky](https://typicode.github.io/husky) for git hooks. Linting runs automatically on `git commit` via `lint-staged`.

## End-to-End Tests

There are two end-to-end test suites. Both run against an environment that is already deployed, so they are not part of `npm run test` or CI. The environment can be deployed from any branch.

| Command           | What it tests                                                                                                   | Where                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `npm run e2e:api` | The REST API (API Gateway). Sends HTTP requests with an ID token.                                               | `packages/cdk/test/lambda/api/` |
| `npm run e2e:web` | The web app in a browser (Chromium): sign-in, chat and RAG chat (Knowledge Base), using [e2e](https://e2e.com). | `packages/e2e/`                 |

`npm run cdk:test:e2e` still works as an alias of `npm run e2e:api`.

### Prerequisites

- GenU is deployed ([deployment to AWS](/README.md#deployment)) and you can run `aws` with credentials for that account. Both commands read the CloudFormation outputs of the stack through [setup-env.sh](/setup-env.sh), which needs the `aws` and `jq` commands.
- Node.js 24.8 or later (22.22.3 or later on Node.js 22). The browser tests need it. Run `npm ci` first.
- A Cognito user that can sign in with a password. The browser tests sign in on the username and password form, so an environment with SAML authentication (`samlAuthEnabled`) is not supported: `npm run e2e:web` stops with a message. Self sign-up can stay disabled. Create one with the commands in [E2E_README.md](/packages/cdk/test/lambda/api/E2E_README.md#create-test-user). Use a dedicated user, because every run creates chats in its history.
- For the browser tests, access to a Claude model on Amazon Bedrock in the model region of the environment, with the same AWS credentials. This is the model of the tests (Claude Haiku 5.5 by default), apart from the model GenU answers with: the tests call it to check the results and, when a recording is missing or no longer matches the screen, to operate the app. A run is charged for both models.
- The first `npm run e2e:web` downloads Chromium.

### Environment variables

| Variable                              | Used by   | Description                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `COGNITO_EMAIL`, `COGNITO_PASSWORD`   | both      | The test user. You set them. Use an address that is not personal. The browser tests handle both as secrets of e2e, and they are not written to the recordings. The password never reaches the model of the tests. The email address, which GenU shows on the screen, is replaced by a name in the text of the screen that the model reads, but it can appear in a screenshot that the model takes when it operates the app. |
| `WEB_URL`                             | `e2e:web` | The URL of the web app. `setup-env.sh` sets it from the stack output `WebUrl`.                                                                                                                                                                                                                                                                                                                                              |
| `VITE_APP_RAG_KNOWLEDGE_BASE_ENABLED` | `e2e:web` | Set by `setup-env.sh`. When it is not `true`, the RAG chat test is skipped.                                                                                                                                                                                                                                                                                                                                                 |
| `E2E_MODEL_ID`                        | `e2e:web` | The Amazon Bedrock model the browser tests call. Default: `global.anthropic.claude-haiku-5-5`.                                                                                                                                                                                                                                                                                                                              |
| `E2E_MODEL_REGION`                    | `e2e:web` | The region the model is called in. Default: the model region of the environment, which `setup-env.sh` sets.                                                                                                                                                                                                                                                                                                                 |

### Run the tests

```bash
export COGNITO_EMAIL=<test user email>
export COGNITO_PASSWORD=<test user password>

# API tests
npm run e2e:api --env=<env>

# Browser tests (English UI)
npm run e2e:web --env=<env>

# Browser tests in the Japanese or Korean UI
npm run e2e:web --env=<env> --target=chromium-ja
npm run e2e:web --env=<env> --target=chromium-ko

# Run one file of the browser tests
npm run e2e:web --env=<env> -- tests/chat.e2e.ts
```

If `--env` is omitted, `context.env` in `cdk.json` is used, as in `npm run web:devw`. To use another AWS profile, set `AWS_PROFILE` and `AWS_REGION` beforehand.

### How the browser tests work

- `packages/e2e/e2e.config.ts` takes the web app URL and the test user from the environment variables above. `npm run e2e:web` turns off the anonymous usage data that e2e sends by default (`E2E_TELEMETRY_DISABLED`).
- `tests/auth.setup.e2e.ts` signs in once on the sign-in screen and saves the session. The other tests start already signed in. It fills the form by the attributes of the form fields, which are the same in every language, and calls no model. What appears after signing in is the menu, which differs by the features an environment has enabled, so a recording of this step would only replay on the environment it was made on.
- `tests/chat.e2e.ts` and `tests/rag-chat.e2e.ts` send a short question and check that a reply is completed and that no error is shown. They do not check what GenU answered: a Knowledge Base whose data source has not been synced declines every question, and the RAG chat test passes on that reply.
- Typing a message is written in natural language (`agent.act`). On the first run the model of the tests operates the app, and e2e records what it did in `packages/e2e/.e2e/cache/`. Later runs replay the recording without calling a model. When the screen has changed and the recording no longer matches, the model operates the app again and the recording is rewritten. The message is then sent with the Enter key.
- The results are checked by the model of the tests on every run (`agent.waitFor`, `agent.assert`), not by locators, so the tests do not depend on the wording or the structure of the screen. A run of the three tests makes about 8 model calls.
- A recording names the controls in the language of the screen, so each language has its own target and its own recordings: `chromium` (English, the default), `chromium-ja` (Japanese) and `chromium-ko` (Korean). The instructions are the same English sentences for every target.
- Reports, traces and screenshots of a run are written to `packages/e2e/.e2e/`. Open `trace.md` in the directory of a failed test to see the screen at the failure.

### Add a test or update the recordings

1. Write the operations with `agent.act` and the checks with `agent.waitFor` or `agent.assert`. A recording keeps what appeared on the screen after the step as its result, and it replays only when the same things appear again. Open the page with `browser.goto(path, { waitUntil: 'networkidle' })` before an `agent.act`, so that what the page loads late is not recorded. End an `agent.act` before anything that differs between runs appears, such as a reply of GenU: the chat tests type the message with `agent.act` and send it with `browser.keyboard.press('Enter')`.
2. Run `npm run e2e:web --env=<env>` for each target. A new recording, or one that no longer matched, is written to `packages/e2e/.e2e/cache/`.
3. Commit the changed files in `packages/e2e/.e2e/cache/`. Review them first: typed text is stored as it is.

When a test fails on a step or a check, e2e deletes the recordings of the steps that the run did not confirm. Restore them with `git checkout`, or run the test again to record them. The recordings are kept when the run is cancelled or the model cannot be reached.

A step that taps a control without an accessible name gets a recording that never replays, and the model operates it on every run (the run output shows `not replayed: truncated`). Give the control a name, or do the step another way: the send button of the chat screens has no accessible name, so the chat tests send a message with Enter.

## Developing with AI Coding Agents

Instructions for AI coding agents are kept in files that are not tied to one tool, so the same rules apply whether you use Kiro, Claude Code or another agent.

- [AGENTS.md](/AGENTS.md) at the repository root describes the repository, the commands and the rules for changes. Kiro and other agents read it automatically. `CLAUDE.md` imports it for Claude Code.
- Agent skills are in `.kiro/skills/`. `.claude/skills` is a symbolic link to the same directory.

> [!NOTE]
> On Windows, Git checks out symbolic links as plain text files unless symbolic links are enabled (Developer Mode, and `git config core.symlinks true` before cloning). Without them, Claude Code does not find the skills; Kiro is not affected.

## When Submitting a Pull Request

We welcome Pull Requests for bug fixes and feature improvements :tada:

When `git commit` is executed, `npm run lint` is executed. But if it fails, the commit causes an error like the following:

```bash
⚠ Running tasks for staged files...
  ❯ package.json — 1 file
    ❯ **/* — 1 file
      ✖ sh -c 'npm run lint' [FAILED]
      ...
```

If you want to ignore this error and create a Draft PR, add the `--no-verify` option as shown below.

```bash
git commit -m "xxx" --no-verify
```

### Review Standards

- Lint rules are used as **review criteria**.
- Please ensure your code passes linting before opening a PR to avoid unnecessary review cycles.
- Consistent style improves readability and reduces back-and-forth in code review.

Also, if there are changes to the CDK, check the snapshots with the following command and update them:

```bash
# Check differences
npm run cdk:test

# Update tests
npm run cdk:test:update-snapshot
```
