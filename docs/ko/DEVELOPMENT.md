## 로컬 환경 설정 절차

개발자를 위한 로컬 환경 설정 절차를 설명합니다. 로컬 환경을 설정하는 경우에도 [AWS로의 배포](/README.md#deployment)가 완료되어야 합니다.

### (권장) Unix 기반 명령을 사용하는 사용자 (Cloud9, Linux, MacOS, Windows WSL/Bash/Git Bash 등)

다음 명령을 실행하면 CloudFormation Output에서 필요한 환경 변수를 동적으로 가져와 서버가 시작됩니다.
이는 내부적으로 `aws`와 `jq` 명령을 사용하므로, 설치되어 있지 않은 경우 실행 전에 설치하세요.

```bash
npm run web:devw
```

> [!TIP]
> AWS 인증에는 [기본 프로필](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-files.html#cli-configure-files-using-profiles)이 사용됩니다.
> 인증에 다른 프로필이나 액세스 키를 사용하려면 환경 변수를 미리 설정하거나 [setup-env.sh](/setup-env.sh)에 추가하세요.
>
> ```bash
> export AWS_PROFILE=''
> export AWS_DEFAULT_REGION=''
> ```

> [!TIP]
> 다른 백엔드 환경으로 전환하여 사용하려면 cdk.json의 context.env를 변경하거나 `npm run web:devw --env=dev2`와 같이 명령줄 인수로 지정하세요.

> [!IMPORTANT]
> 배포된 API는 배포된 프런트엔드의 오리진에서 오는 요청만 받으므로, `allowedDevOrigins`에 로컬 오리진을 추가하고 배포하세요. 설정하지 않으면 브라우저 콘솔에 `No 'Access-Control-Allow-Origin' header is present on the requested resource`라는 CORS 오류가 표시되고, 대화 기록 저장 등의 API 호출이 실패합니다.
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
> 스킴 + 호스트(+ 포트) 형식으로 지정하세요(끝의 슬래시나 경로를 포함하면 일치하지 않습니다). 프로덕션 환경에서는 설정하지 않는 것을 권장합니다.

### Windows 사용자

Windows 사용자를 위해 개발 환경을 설정하는 PowerShell 스크립트 `web_devw_win.ps1`을 준비했으며, `web:devww`(w가 하나 더 있음)로 실행할 수 있습니다. 이 스크립트는 `setup-env.sh`와 유사하지만 PowerShell에 맞게 조정되었으며, `aws` 명령은 필요하지만 `jq`는 필요하지 않습니다.

```bash
npm run web:devww
```

성공적으로 실행되면 http://localhost:5173에서 시작되므로 브라우저에서 액세스해 보세요. AWS 프로필은 `-profile`로 지정할 수 있지만, Windows에서 인수를 지정할 때는 `npm run web:devww '--' -profile dev`와 같이 `--`를 작은따옴표로 묶어주세요. 이는 `npm`의 알려진 문제입니다 ([Issue 3136](https://github.com/npm/cli/issues/3136#issuecomment-2632044780)).

### 기타 사용자

환경 변수를 수동으로 설정하는 것도 가능합니다. 하지만 변수가 많기 때문에 일반적으로 위에서 설명한 `npm run web:devw` 방법을 권장합니다.
수동으로 설정하는 경우 `/packages/web/.env`에 `.env` 파일을 생성하고 다음과 같이 환경 변수를 설정합니다:

```bash
VITE_APP_API_ENDPOINT=https://xxxxxxxxxx.execute-api.ap-northeast-1.amazonaws.com/api/
VITE_APP_REGION=ap-northeast-1
### 나머지 변수 생략 ###
```

필요한 환경 변수와 그 값은 [`setup-env.sh`](/setup-env.sh)와 CloudFormation Output 값(관리 콘솔에서)을 참조하세요.
환경 변수가 설정되면 다음 명령을 실행합니다:

```bash
npm run web:dev
```

성공적으로 실행되면 http://localhost:5173에서 시작되므로 브라우저에서 액세스해 보세요.

## E2E 테스트

E2E 테스트는 두 종류가 있습니다. 둘 다 이미 배포된 환경에 대해 실행하므로 `npm run test`나 CI에는 포함되지 않습니다. 환경은 어떤 브랜치에서 배포한 것이어도 됩니다.

| 명령어            | 테스트 대상                                                                                                   | 위치                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `npm run e2e:api` | REST API (API Gateway). ID 토큰을 붙여 HTTP 요청을 보냅니다.                                                  | `packages/cdk/test/lambda/api/` |
| `npm run e2e:web` | 브라우저(Chromium)에서의 웹 앱. 로그인, 채팅, RAG 채팅(Knowledge Base)을 [e2e](https://e2e.com)로 확인합니다. | `packages/e2e/`                 |

`npm run cdk:test:e2e`는 `npm run e2e:api`의 별칭으로 계속 사용할 수 있습니다.

### 사전 요구 사항

- GenU가 배포되어 있고 ([AWS에 배포](/README.md#deployment)), 해당 계정의 자격 증명으로 `aws` 명령을 실행할 수 있어야 합니다. 두 명령 모두 [setup-env.sh](/setup-env.sh)를 통해 스택의 CloudFormation Output을 읽으므로 `aws`와 `jq`가 필요합니다.
- Node.js 24.8 이상 (Node.js 22의 경우 22.22.3 이상). 브라우저 테스트에 필요합니다. 먼저 `npm ci`를 실행하세요.
- 비밀번호로 로그인할 수 있는 Cognito 사용자. 브라우저 테스트는 사용자 이름과 비밀번호 폼으로 로그인하므로 SAML 인증 (`samlAuthEnabled`) 환경은 지원하지 않습니다. `npm run e2e:web`은 메시지를 출력하고 멈춥니다. 셀프 가입은 비활성화된 상태로 두어도 됩니다. [E2E_README.md](/packages/cdk/test/lambda/api/E2E_README.md#create-test-user)의 명령으로 생성합니다. 실행할 때마다 기록에 채팅이 만들어지므로 전용 사용자를 사용하세요.
- 브라우저 테스트에서는 환경의 모델 리전에서 Amazon Bedrock의 Claude 모델을 같은 AWS 자격 증명으로 호출할 수 있어야 합니다. 이것은 GenU가 답변에 사용하는 모델과는 별개인 테스트용 모델 (기본값은 Claude Haiku 5.5)입니다. 테스트는 결과 확인과, 기록이 없거나 화면과 맞지 않게 되었을 때의 앱 조작에 이 모델을 사용합니다. 실행하면 두 모델 모두의 이용 요금이 발생합니다.
- 처음 `npm run e2e:web`을 실행하면 Chromium을 다운로드합니다.

### 환경 변수

| 변수                                  | 사용하는 명령 | 설명                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `COGNITO_EMAIL`, `COGNITO_PASSWORD`   | 둘 다         | 테스트 사용자. 직접 설정합니다. 개인의 것이 아닌 이메일 주소를 사용하세요. 브라우저 테스트는 둘 다 e2e의 secret으로 다루며, 기록에는 저장되지 않습니다. 비밀번호는 테스트용 모델에 전달되지 않습니다. 이메일 주소는 GenU가 화면에 표시합니다. 모델이 읽는 화면의 텍스트에서는 이름으로 바뀌지만, 모델이 앱을 조작할 때 찍는 스크린샷에는 보일 수 있습니다. |
| `WEB_URL`                             | `e2e:web`     | 웹 앱의 URL. `setup-env.sh`가 스택의 Output `WebUrl`에서 설정합니다.                                                                                                                                                                                                                                                                                       |
| `VITE_APP_RAG_KNOWLEDGE_BASE_ENABLED` | `e2e:web`     | `setup-env.sh`가 설정합니다. `true`가 아니면 RAG 채팅 테스트는 건너뜁니다.                                                                                                                                                                                                                                                                                 |
| `E2E_MODEL_ID`                        | `e2e:web`     | 브라우저 테스트가 호출하는 Amazon Bedrock 모델. 기본값은 `global.anthropic.claude-haiku-5-5`입니다.                                                                                                                                                                                                                                                        |
| `E2E_MODEL_REGION`                    | `e2e:web`     | 모델을 호출하는 리전. 기본값은 `setup-env.sh`가 설정하는 환경의 모델 리전입니다.                                                                                                                                                                                                                                                                           |

### 테스트 실행

```bash
export COGNITO_EMAIL=<테스트 사용자 이메일>
export COGNITO_PASSWORD=<테스트 사용자 비밀번호>

# API 테스트
npm run e2e:api --env=<env>

# 브라우저 테스트 (영어 화면)
npm run e2e:web --env=<env>

# 일본어, 한국어 화면에서의 브라우저 테스트
npm run e2e:web --env=<env> --target=chromium-ja
npm run e2e:web --env=<env> --target=chromium-ko

# 브라우저 테스트의 파일 하나만 실행
npm run e2e:web --env=<env> -- tests/chat.e2e.ts
```

`--env`를 생략하면 `npm run web:devw`와 마찬가지로 `cdk.json`의 `context.env`가 사용됩니다. 다른 AWS 프로파일을 사용하려면 미리 `AWS_PROFILE`과 `AWS_REGION`을 설정하세요.

### 브라우저 테스트의 동작 방식

- `packages/e2e/e2e.config.ts`는 웹 앱의 URL과 테스트 사용자를 위의 환경 변수에서 읽습니다. e2e가 기본으로 보내는 익명 사용 데이터는 `npm run e2e:web`이 비활성화합니다 (`E2E_TELEMETRY_DISABLED`).
- `tests/auth.setup.e2e.ts`가 로그인 화면에서 한 번 로그인하고 세션을 저장합니다. 다른 테스트는 로그인된 상태에서 시작합니다. 폼 입력은 어느 언어에서나 같은 입력 필드의 속성을 사용하며, 모델을 호출하지 않습니다. 로그인 후에 나타나는 메뉴는 환경에서 활성화한 기능에 따라 달라집니다. 이 조작을 기록으로 만들면 기록을 만든 환경에서만 재생할 수 있기 때문입니다.
- `tests/chat.e2e.ts`와 `tests/rag-chat.e2e.ts`는 짧은 질문을 보내고, 응답이 완료되었는지와 오류가 표시되지 않았는지를 확인합니다. GenU의 답변 내용은 확인하지 않습니다. 데이터 소스를 동기화하지 않은 Knowledge Base는 모든 질문에 답할 수 없다고 응답하지만, RAG 채팅 테스트는 그 응답으로도 통과합니다.
- 메시지 입력은 자연어 (`agent.act`)로 작성되어 있습니다. 첫 실행에서는 테스트용 모델이 앱을 조작하고, e2e가 그 조작을 `packages/e2e/.e2e/cache/`에 기록합니다. 다음 실행부터는 모델을 호출하지 않고 기록을 재생합니다. 화면이 바뀌어 기록이 맞지 않게 되면 모델이 다시 조작하고 기록이 다시 작성됩니다. 입력한 메시지는 Enter 키로 보냅니다.
- 결과 확인은 로케이터가 아니라 매번 테스트용 모델이 수행합니다 (`agent.waitFor`, `agent.assert`). 따라서 테스트는 화면의 문구나 구조에 의존하지 않습니다. 테스트 3 개를 한 번 실행하면 모델을 8 회 정도 호출합니다.
- 기록은 화면 언어로 된 컨트롤의 이름을 가집니다. 따라서 언어마다 대상 (target)과 기록을 나누었습니다. `chromium` (영어, 기본값), `chromium-ja` (일본어), `chromium-ko` (한국어)입니다. 지시문은 모든 대상에서 같은 영어 문장입니다.
- 실행의 리포트, 트레이스, 스크린샷은 `packages/e2e/.e2e/`에 출력됩니다. 실패한 테스트의 디렉터리에 있는 `trace.md`를 열면 실패 시점의 화면을 확인할 수 있습니다.

### 테스트 추가와 기록 갱신

1. 조작은 `agent.act`, 확인은 `agent.waitFor` 또는 `agent.assert`로 작성합니다. 기록은 조작 후에 화면에 나타난 것을 결과로 가지며, 같은 것이 나타날 때만 재생됩니다. `agent.act` 앞에서 `browser.goto(path, { waitUntil: 'networkidle' })`로 페이지를 여세요. 늦게 로드되는 것이 기록되는 것을 막습니다. 또한 GenU의 답변처럼 실행할 때마다 달라지는 것이 나타나기 전에 `agent.act`를 끝내세요. 채팅 테스트는 메시지 입력을 `agent.act`로 하고, 전송은 `browser.keyboard.press('Enter')`로 합니다.
2. 대상마다 `npm run e2e:web --env=<env>`를 실행합니다. 새 기록과, 화면과 맞지 않게 된 기록이 `packages/e2e/.e2e/cache/`에 작성됩니다.
3. `packages/e2e/.e2e/cache/`의 변경된 파일을 커밋합니다. 입력한 텍스트가 그대로 저장되므로 먼저 내용을 확인하세요.

테스트가 조작이나 확인에서 실패하면 e2e는 그 실행에서 확인하지 못한 조작의 기록을 삭제합니다. `git checkout`으로 되돌리거나, 다시 실행하여 기록하세요. 실행을 중단했을 때와 모델을 호출할 수 없었을 때는 기록이 남습니다.

접근성 이름 (accessible name)이 없는 컨트롤을 누르는 조작은 재생할 수 없는 기록이 되어, 매번 모델이 조작합니다 (실행 결과에 `not replayed: truncated`로 표시됩니다). 컨트롤에 이름을 붙이거나 다른 방법으로 조작하세요. 채팅 화면의 전송 버튼에는 접근성 이름이 없으므로, 채팅 테스트는 Enter로 메시지를 보냅니다.

## AI 코딩 에이전트로 개발하기

AI 코딩 에이전트용 지침은 특정 도구에 종속되지 않는 파일로 관리하므로, Kiro, Claude Code 또는 다른 에이전트를 사용해도 같은 규칙이 적용됩니다.

- 저장소 루트의 [AGENTS.md](/AGENTS.md)에 저장소 구성, 명령어, 변경 시 규칙이 있습니다. Kiro 등의 에이전트는 자동으로 읽어 들입니다. Claude Code용으로는 `CLAUDE.md`에서 가져옵니다.
- 에이전트 스킬은 `.kiro/skills/`에 있습니다. `.claude/skills`는 같은 디렉터리를 가리키는 심볼릭 링크입니다.

> [!NOTE]
> Windows에서는 심볼릭 링크를 활성화하지 않으면(개발자 모드와 clone 전 `git config core.symlinks true`) Git이 심볼릭 링크를 텍스트 파일로 체크아웃합니다. 이 경우 Claude Code에서 스킬을 찾을 수 없습니다. Kiro에는 영향이 없습니다.

## Pull Request 제출 시

버그 수정 및 기능 개선을 위한 Pull Request를 환영합니다 :tada:

`git commit`이 실행되면 `npm run lint`가 실행됩니다. 하지만 실패하면 다음과 같은 오류로 커밋이 실패합니다:

```bash
⚠ Running tasks for staged files...
  ❯ package.json — 1 file
    ❯ **/* — 1 file
      ✖ sh -c 'npm run lint' [FAILED]
      ...
```

이 오류를 무시하고 Draft PR을 생성하려면 다음과 같이 `--no-verify` 옵션을 추가하세요.

```bash
git commit -m "xxx" --no-verify
```

또한 CDK에 변경사항이 있는 경우 다음 명령으로 스냅샷을 확인하고 업데이트하세요:

```bash
# 차이점 확인
npm run cdk:test

# 테스트 업데이트
npm run cdk:test:update-snapshot
```
