## ローカル環境構築手順

開発者用にローカル環境を構築する手順を説明します。なお、ローカル環境を構築する場合も、[AWS へのデプロイ](/README.md#デプロイ)は完了している必要があります。

### (推奨) Unix 系コマンドが使えるユーザー (Cloud9, Linux, MacOS, Windows WSL/Bash/Git Bash 等)

以下のコマンドを実行することで、必要な環境変数を CloudFormation の Output から動的に取得し、サーバーを起動します。
なお、内部で `aws` コマンドと `jq` コマンドを利用しているので、未インストールの場合はインストールしてから実行してください。

```bash
npm run web:devw
```

> [!TIP]
> AWSへの認証には[デフォルトのプロファイル](https://docs.aws.amazon.com/ja_jp/cli/latest/userguide/cli-configure-files.html#cli-configure-files-using-profiles)が利用されます。
> 別のプロファイルやアクセスキーを認証に使いたい場合はあらかじめ環境変数をセットしておくか、[setup-env.sh](/setup-env.sh)に追加しておくことができます。
>
> ```bash
> export AWS_PROFILE=''
> export AWS_DEFAULT_REGION=''
> ```

> [!TIP]
> バックエンドの環境を切り替えて利用したい際は、cdk.json の context.env を変更するか、`npm run web:devw --env=dev2` のようにコマンドライン引数で指定してください。

> [!IMPORTANT]
> デプロイされた API はデプロイされたフロントエンドのオリジンからのリクエストのみを受け付けるため、`allowedDevOrigins` にローカルのオリジンを追加してデプロイしてください。設定しない場合、ブラウザのコンソールに `No 'Access-Control-Allow-Origin' header is present on the requested resource` という CORS エラーが表示され、会話履歴の保存などの API 呼び出しが失敗します。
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
> スキーム + ホスト（+ ポート）の形式で指定してください（末尾のスラッシュやパスを含めると一致しません）。本番環境では設定しないことを推奨します。

### Windows ユーザー

Windows ユーザー用に開発環境を立ち上げる PowerShell スクリプト `web_devw_win.ps1` を用意しており、`web:devww` から起動できます (`w` が一つ多い)。`setup-env.sh` を PowerShell に置き換えたのに近いスクリプトで、`aws` コマンドは必要ですが `jq` は必要ありません。

```bash
npm run web:devww
```

正常に実行されれば http://localhost:5173 で起動しますので、ブラウザからアクセスしてみてください。AWS のプロファイルは `-profile` で指定できますが、Windows 上で引数を指定する際は `npm run web:devww '--' -profile dev` といったように `--` をシングルクウォートで囲ってください。これは `npm` の既知の不具合になります ([Issue 3136](https://github.com/npm/cli/issues/3136#issuecomment-2632044780))。

### その他のユーザー

手動で環境変数を設定することも可能です。ただし、数が多いため、基本的には前述した `npm run web:devw` の方法を推奨します。
手動で設定する場合は `.env` ファイルを `/packages/web/.env` に作成し、以下のように環境変数を設定してください。

```bash
VITE_APP_API_ENDPOINT=https://xxxxxxxxxx.execute-api.ap-northeast-1.amazonaws.com/api/
VITE_APP_REGION=ap-northeast-1
### 以降省略 ###
```

必要な環境変数とその値は [`setup-env.sh`](/setup-env.sh) と CloudFormation の Output の値 (マネージメントコンソール) を照合して設定してください。
環境変数の設定ができたら、以下のコマンドを実行します。

```bash
npm run web:dev
```

正常に実行されれば http://localhost:5173 で起動しますので、ブラウザからアクセスしてみてください。

## Lint とコードスタイル

このプロジェクトでは、コード品質と一貫したスタイルを保つために **ESLint** と **Prettier** を使用しています。

### ESLint の設定

- **設定ファイルの場所**: ESLint の設定は各パッケージディレクトリに配置されています:
  - `packages/web/.eslintrc.cjs` (フロントエンド)
  - `packages/cdk/.eslintrc.cjs` (CDK/インフラ)
  - `browser-extension/.eslintrc.json` (ブラウザ拡張)
- **ベースルール**: 以下の一般的な設定を拡張しています:
  - `eslint:recommended`
  - `plugin:@typescript-eslint/recommended`
  - `plugin:react-hooks/recommended` (React コード用)
  - `plugin:tailwindcss/recommended` (フロントエンド用)
- **主要なルール**:
  - 未使用のインポート/変数の検出
  - React Hooks のルール (例: `exhaustive-deps`)
  - 日本語文字列の検出 (i18n 対応)
  - YAML のフォーマットとキーのソート

### ESLint の実行

コミット前に以下を実行してください:

```bash
npm run lint
```

自動修正を行う場合:

```bash
npm run web:lint:fix  # フロントエンドコード用
```

### Pre-commit フック

このリポジトリでは [Husky](https://typicode.github.io/husky) を使用して Git フックを管理しています。`git commit` 時に `lint-staged` 経由で自動的に lint が実行されます。

## E2E テスト

E2E テストは 2 種類あります。どちらもデプロイ済みの環境に対して実行するため、`npm run test` や CI には含まれません。環境はどのブランチからデプロイしたものでも構いません。

| コマンド          | テスト対象                                                                                                                        | 場所                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `npm run e2e:api` | REST API (API Gateway)。ID トークンを付けて HTTP リクエストを送ります。                                                           | `packages/cdk/test/lambda/api/` |
| `npm run e2e:web` | ブラウザ (Chromium) での Web アプリ。サインイン、チャット、RAG チャット (Knowledge Base) を [e2e](https://e2e.com) で確認します。 | `packages/e2e/`                 |

`npm run cdk:test:e2e` は `npm run e2e:api` の別名として引き続き使えます。

### 前提条件

- GenU がデプロイ済み ([AWS へのデプロイ](/README_ja.md#デプロイ)) で、そのアカウントの認証情報で `aws` コマンドが使えること。どちらのコマンドも [setup-env.sh](/setup-env.sh) 経由でスタックの CloudFormation Output を読むため、`aws` と `jq` が必要です。
- Node.js 24.8 以上 (Node.js 22 の場合は 22.22.3 以上)。ブラウザテストで必要です。先に `npm ci` を実行してください。
- パスワードでサインインできる Cognito ユーザー。セルフサインアップは無効のままで構いません。[E2E_README.md](/packages/cdk/test/lambda/api/E2E_README.md#create-test-user) のコマンドで作成します。テストが履歴にチャットを作成するため、専用のユーザーを使ってください。
- 初回の `npm run e2e:web` で Chromium をダウンロードします。

### 環境変数

| 変数                                  | 使うコマンド | 説明                                                                                                                            |
| ------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `COGNITO_EMAIL`, `COGNITO_PASSWORD`   | 両方         | テスト用ユーザー。自分で設定します。ブラウザテストはパスワードを e2e の secret として渡すため、モデルやログには表示されません。 |
| `WEB_URL`                             | `e2e:web`    | Web アプリの URL。`setup-env.sh` がスタックの Output `WebUrl` から設定します。                                                  |
| `VITE_APP_RAG_KNOWLEDGE_BASE_ENABLED` | `e2e:web`    | `setup-env.sh` が設定します。`true` でない場合、RAG チャットのテストはスキップされます。                                        |
| `E2E_TELEMETRY_DISABLED`              | `e2e:web`    | e2e がテレメトリを送らないよう、スクリプトが `1` を設定します。                                                                 |

### テストの実行

```bash
export COGNITO_EMAIL=<テスト用ユーザーのメールアドレス>
export COGNITO_PASSWORD=<テスト用ユーザーのパスワード>

# API テスト
npm run e2e:api --env=<env>

# ブラウザテスト
npm run e2e:web --env=<env>

# ブラウザテストのうち 1 ファイルだけ実行
npm run e2e:web --env=<env> -- tests/chat.e2e.ts
```

`--env` を省略すると、`npm run web:devw` と同じく `cdk.json` の `context.env` を使います。別の AWS プロファイルを使う場合は、事前に `AWS_PROFILE` と `AWS_REGION` を設定してください。

### ブラウザテストの仕組み

- `packages/e2e/e2e.config.ts` が、Web アプリの URL とテスト用ユーザーを上記の環境変数から読みます。ブラウザの言語は英語に固定しているため、ロケーターは英語の UI 文言を使います。
- `tests/auth.setup.e2e.ts` が Amplify のサインイン画面で 1 回だけサインインし、セッションを保存します。ほかのテストはサインイン済みの状態で始まります。
- `tests/chat.e2e.ts` と `tests/rag-chat.e2e.ts` は短い質問を送り、返答が完了したこととエラーが表示されていないことを確認します。モデルの回答内容は確認しません。
- 要素はロールと名前で探すため、モデルは呼び出しません。`--strict-cache` で実行するので、自然言語のステップ (`agent.act`) は `packages/e2e/.e2e/cache/` の記録から再生され、記録が古い場合はモデルを呼ばずにテストが失敗します。同じコミットなら毎回同じ結果になります。
- 実行のレポート、トレース、スクリーンショットは `packages/e2e/.e2e/` に出力されます。失敗したテストのディレクトリにある `trace.md` で、失敗時の画面を確認できます。

### テストの追加と記録のやり直し

`screen.getByRole(...)` などのロケーターを優先してください。ロケーターでは難しい場所にだけ `agent.act` を使います。`agent.act` は、最初の実行でステップを記録するためにモデルが必要です。

1. `packages/e2e/e2e.config.ts` にモデルを設定します ([Models](https://e2e.com/docs/models))。Amazon Bedrock の場合は、`packages/e2e` に `@ai-sdk/amazon-bedrock` をインストールし、`agents: { default: { model: bedrock('global.anthropic.claude-sonnet-4-6') } }` を設定します。AWS の認証情報は `AWS_PROFILE` などの環境から読まれます。
2. e2e が記録を書き込めるよう、`--strict-cache` を付けずに実行します。`source ./setup-env.sh <env>` のあと、`packages/e2e` で `npx e2e run` を実行します。
3. `packages/e2e/.e2e/cache/` の変更をコミットします。入力した文字列はそのまま保存されるため、先に内容を確認してください。
4. もう一度 `npm run e2e:web` を実行し、モデルなしで記録が再生されることを確認します。

UI が変わって記録が古くなると、`npm run e2e:web` は `REPLAY_STALE` で失敗します。上の手順で記録し直してください。

## AI コーディングエージェントで開発する場合

AI コーディングエージェント向けの指示は特定のツールに依存しないファイルで管理しているため、Kiro でも Claude Code でも、その他のエージェントでも同じルールが適用されます。

- リポジトリ直下の [AGENTS.md](/AGENTS.md) に、リポジトリの構成、コマンド、変更時のルールを記載しています。Kiro などのエージェントは自動で読み込みます。Claude Code 向けには `CLAUDE.md` から読み込んでいます。
- エージェントスキルは `.kiro/skills/` にあります。`.claude/skills` は同じディレクトリへのシンボリックリンクです。

> [!NOTE]
> Windows では、シンボリックリンクを有効にしていない場合 (開発者モードと、clone 前の `git config core.symlinks true`)、Git はシンボリックリンクをテキストファイルとしてチェックアウトします。その場合 Claude Code からはスキルが見えません。Kiro には影響しません。

## Pull Request を出す場合

バグ修正や機能改善などの Pull Request は歓迎しております :tada:

`git commit`が実行された際、`npm run lint`が実行されます。しかし、失敗すると、以下のようなエラーが発生します。

```bash
⚠ Running tasks for staged files...
  ❯ package.json — 1 file
    ❯ **/* — 1 file
      ✖ sh -c 'npm run lint' [FAILED]
      ...
```

もし、このエラーを無視してDraft PR を作成したい場合は、以下のように `--no-verify` オプションを付けてください。

```bash
git commit -m "xxx" --no-verify
```

### レビュー基準

- Lint ルールは**レビュー基準**として使用されます。
- 不要なレビューサイクルを避けるため、PR を開く前にコードが lint を通過することを確認してください。
- 一貫したスタイルは可読性を向上させ、コードレビューでのやり取りを減らします。

もしCDK に変更があれば以下のコマンドでスナップショットの確認を行いスナップショットを更新してください。

```bash
# 差分を確認
npm run cdk:test

# テストを更新
npm run cdk:test:update-snapshot
```
