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
- パスワードでサインインできる Cognito ユーザー。ブラウザテストはユーザー名とパスワードのフォームでサインインするため、SAML 認証 (`samlAuthEnabled`) の環境には対応していません。`npm run e2e:web` はメッセージを出して止まります。セルフサインアップは無効のままで構いません。[E2E_README.md](/packages/cdk/test/lambda/api/E2E_README.md#create-test-user) のコマンドで作成します。実行のたびに履歴にチャットが作成されるため、専用のユーザーを使ってください。
- ブラウザテストでは、環境のモデルリージョンで Amazon Bedrock の Claude のモデルを、同じ AWS の認証情報で呼び出せること。これは GenU が回答に使うモデルとは別の、テスト用のモデル (デフォルトは Claude Haiku 5.5) です。テストは結果の確認と、記録がないか画面と合わなくなったときのアプリの操作に、このモデルを使います。実行すると、両方のモデルの利用料がかかります。
- 初回の `npm run e2e:web` で Chromium をダウンロードします。

### 環境変数

| 変数                                  | 使うコマンド | 説明                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `COGNITO_EMAIL`, `COGNITO_PASSWORD`   | 両方         | テスト用ユーザー。自分で設定します。個人のものではないメールアドレスを使ってください。ブラウザテストはどちらも e2e の secret として扱い、記録には書かれません。パスワードがテスト用のモデルに渡ることはありません。メールアドレスは GenU が画面に表示します。モデルが読む画面のテキストでは名前に置き換えられますが、モデルがアプリを操作するときに撮るスクリーンショットには写ることがあります。 |
| `WEB_URL`                             | `e2e:web`    | Web アプリの URL。`setup-env.sh` がスタックの Output `WebUrl` から設定します。                                                                                                                                                                                                                                                                                                                    |
| `VITE_APP_RAG_KNOWLEDGE_BASE_ENABLED` | `e2e:web`    | `setup-env.sh` が設定します。`true` でない場合、RAG チャットのテストはスキップされます。                                                                                                                                                                                                                                                                                                          |
| `E2E_MODEL_ID`                        | `e2e:web`    | ブラウザテストが呼び出す Amazon Bedrock のモデル。デフォルトは `global.anthropic.claude-haiku-5-5` です。                                                                                                                                                                                                                                                                                         |
| `E2E_MODEL_REGION`                    | `e2e:web`    | モデルを呼び出すリージョン。デフォルトは、`setup-env.sh` が設定する環境のモデルリージョンです。                                                                                                                                                                                                                                                                                                   |

### テストの実行

```bash
export COGNITO_EMAIL=<テスト用ユーザーのメールアドレス>
export COGNITO_PASSWORD=<テスト用ユーザーのパスワード>

# API テスト
npm run e2e:api --env=<env>

# ブラウザテスト (英語の画面)
npm run e2e:web --env=<env>

# 日本語、韓国語の画面でのブラウザテスト
npm run e2e:web --env=<env> --target=chromium-ja
npm run e2e:web --env=<env> --target=chromium-ko

# ブラウザテストの 1 ファイルだけを実行
npm run e2e:web --env=<env> -- tests/chat.e2e.ts
```

`--env` を省略すると、`npm run web:devw` と同じく `cdk.json` の `context.env` が使われます。別の AWS プロファイルを使う場合は、事前に `AWS_PROFILE` と `AWS_REGION` を設定してください。

### ブラウザテストの仕組み

- `packages/e2e/e2e.config.ts` は、Web アプリの URL とテスト用ユーザーを上記の環境変数から読みます。e2e がデフォルトで送る匿名の利用データは、`npm run e2e:web` が無効にしています (`E2E_TELEMETRY_DISABLED`)。
- `tests/auth.setup.e2e.ts` がサインイン画面で 1 回サインインし、セッションを保存します。ほかのテストはサインイン済みの状態から始まります。フォームへの入力は、どの言語でも同じである入力欄の属性を使って行い、モデルは呼びません。サインイン後に現れるメニューは、環境で有効にした機能によって変わります。この操作を記録にすると、記録を作った環境でしか再生できないためです。
- `tests/chat.e2e.ts` と `tests/rag-chat.e2e.ts` は短い質問を送り、返答が完了したこととエラーが表示されていないことを確認します。GenU の回答の内容は確認しません。データソースを同期していない Knowledge Base はどの質問にも「答えられない」と返しますが、RAG チャットのテストはその返答でも通ります。
- メッセージの入力は自然言語 (`agent.act`) で書いています。最初の実行ではテスト用のモデルがアプリを操作し、e2e がその操作を `packages/e2e/.e2e/cache/` に記録します。次の実行からは、モデルを呼ばずに記録を再生します。画面が変わって記録が合わなくなったときは、モデルが操作し直し、記録が書き替えられます。入力したメッセージは Enter キーで送信します。
- 結果の確認は、ロケーターではなく、毎回テスト用のモデルが行います (`agent.waitFor`、`agent.assert`)。そのため、テストは画面の文言や構造に依存しません。3 本のテストを 1 回実行すると、モデルを 8 回ほど呼び出します。
- 記録は、画面の言語での部品の名前を持ちます。そのため、言語ごとに対象 (target) と記録を分けています。`chromium` (英語、デフォルト)、`chromium-ja` (日本語)、`chromium-ko` (韓国語) です。指示文は、どの対象でも同じ英語の文です。
- 実行のレポート、トレース、スクリーンショットは `packages/e2e/.e2e/` に出力されます。失敗したテストのディレクトリにある `trace.md` を開くと、失敗時の画面を確認できます。

### テストの追加と記録の更新

1. 操作は `agent.act`、確認は `agent.waitFor` か `agent.assert` で書きます。記録は、操作のあとに画面に現れたものを結果として持ち、同じものが現れたときだけ再生されます。`agent.act` の前に `browser.goto(path, { waitUntil: 'networkidle' })` でページを開いてください。遅れて読み込まれるものが記録されるのを防ぎます。また、GenU の回答のように実行のたびに変わるものが現れる前に、`agent.act` を終えてください。チャットのテストは、メッセージの入力を `agent.act` で行い、送信は `browser.keyboard.press('Enter')` で行っています。
2. 対象ごとに `npm run e2e:web --env=<env>` を実行します。新しい記録と、画面と合わなくなった記録が `packages/e2e/.e2e/cache/` に書かれます。
3. `packages/e2e/.e2e/cache/` の変更されたファイルをコミットします。入力したテキストがそのまま保存されるため、先に内容を確認してください。

テストが操作や確認で失敗すると、e2e はその実行で確認できなかった操作の記録を削除します。`git checkout` で戻すか、もう一度実行して記録し直してください。実行を中断したときと、モデルを呼び出せなかったときは、記録は残ります。

アクセシブルネームのない部品を押す操作は、再生できない記録になり、毎回モデルが操作します (実行結果に `not replayed: truncated` と表示されます)。部品に名前を付けるか、別の方法で操作してください。チャット画面の送信ボタンにはアクセシブルネームがないため、チャットのテストは Enter でメッセージを送っています。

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
