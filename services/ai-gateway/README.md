# ai-gateway

Overleaf 웹 서버가 내부 docker 네트워크로 프록시하는 AI 중계 서비스.
에디터 요청을 Claude(Anthropic) / ChatGPT(OpenAI)로 전달하고 사용량을 JSONL로 기록한다.
npm 의존성 없음 (Node.js >= 20, 내장 `node:http` + 전역 `fetch`).

```sh
npm start        # node index.js
npm test         # node --test
```

## 환경 변수

| 변수 | 기본값 | 설명 |
|---|---|---|
| `PORT` | `3080` | 수신 포트 (host `0.0.0.0`) |
| `AI_GATEWAY_TOKEN` | (없음) | 설정 시 `/health` 외 모든 요청에 `X-Service-Token` 헤더 일치 필요, 아니면 401 |
| `ANTHROPIC_API_KEY` | (없음) | 없으면 `provider:"anthropic"` 요청은 503 |
| `OPENAI_API_KEY` | (없음) | 없으면 `provider:"openai"` 요청은 503 |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | |
| `OPENAI_MODEL` | `gpt-4.1` | |
| `ANTHROPIC_FALLBACKS` | `auto` | 거절(refusal) 시 서버측 대체 모델 재시도(`fallbacks:"default"`, beta `server-side-fallback-2026-07-01`). `auto`=지원 모델(sonnet-5-5, opus-5*, fable-5*)에서만 켬, `on`/`off` 강제 |
| `USAGE_LOG_PATH` | `/var/lib/ai-gateway/usage.jsonl` | 상위 디렉터리 자동 생성. 기록 실패해도 요청은 실패하지 않음 |
| `AI_MAX_TOKENS` | `4096` | 응답 최대 토큰 |
| `AI_TIMEOUT_MS` | `120000` | 업스트림 타임아웃 |

## 엔드포인트

모두 JSON 입출력, 본문 최대 2MB(초과 시 413).
오류: 검증 실패 400 `{error}` / 인증 401 `{error}` / 업스트림 오류·타임아웃·거절 502 `{error, provider}` / 키 미설정 503 `{error}`.

공통 성공 응답 (`/v1/chat`, `/v1/rewrite`, `/v1/define`):

```json
{ "text": "...", "provider": "anthropic", "model": "claude-sonnet-5-5", "usage": { "inputTokens": 120, "outputTokens": 45 } }
```

- `GET /health` → `{ "ok": true, "providers": { "anthropic": true, "openai": false } }` (토큰 불필요)
- `POST /v1/chat`
  `{ provider?: "anthropic"|"openai", messages: [{role:"user"|"assistant", content:string}], context?: string, userId?, projectId? }`
  첫/마지막 메시지는 `user`. `context`(현재 문서 발췌)는 system prompt에 들어간다.
- `POST /v1/rewrite`
  `{ provider?, instruction: string, text: string, context?: string, format?: "markdown"|"latex", userId?, projectId? }`
  `text`는 선택 문단을 대체할 텍스트만 반환 (수식·LaTeX 명령·`[@key]`/`\cite{}`·상호참조 보존, 감싼 ``` 펜스는 제거).
- `POST /v1/define`
  `{ provider?, word: string (≤200자), sentence?: string, userId?, projectId? }`
  한국어 1~3문장 설명 + 문장 속 의미 + (영어 학술어면) `EN: ...` 짧은 영어 풀이.
- `GET /v1/usage?since=ISO8601`
  `{ since, totals:{requests, ok, errors, inputTokens, outputTokens}, rows:[{userId, provider, requests, ok, errors, inputTokens, outputTokens}] }`

## 사용량 로그

요청마다 한 줄: `{ts, endpoint, provider, model, userId, projectId, inputTokens, outputTokens, ms, ok, error?}`.
API 키와 본문 텍스트는 기록하지 않는다. 400/503/502도 `ok:false`로 기록된다.

## Docker

```sh
docker build -t overleaf/ai-gateway services/ai-gateway
docker run -e ANTHROPIC_API_KEY=... -e AI_GATEWAY_TOKEN=... -v ai-gateway-data:/var/lib/ai-gateway overleaf/ai-gateway
```
