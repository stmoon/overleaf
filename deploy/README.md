# 마크다운 논문 작성 시스템 — 배포

Overleaf Community Edition을 고쳐서 만든 논문 작성 환경이다. 마크다운으로 쓰면 저널 양식에 맞는 LaTeX와 PDF가 만들어진다.
설계는 Notion의 「Overleaf 확장 — 마크다운 기반 논문 작성 시스템」 문서를 따른다.

## 구성

| 서비스 | 역할 | 소스 |
| --- | --- | --- |
| `overleaf` | 수정한 Overleaf CE (편집기와 컴파일 서버) | `services/web`, `services/clsi`, `deploy/overleaf/` |
| `mongo` | 프로젝트·사용자 데이터 (레플리카셋) | 공식 이미지 |
| `redis` | 실시간 편집·세션 | 공식 이미지 |
| `ai-gateway` | Claude·ChatGPT 중계, 사용량 기록 | `services/ai-gateway/` |
| `git-service` | 프로젝트별 Git 저장소, 커밋·브랜치·diff·latexdiff | `services/git-service/` |

마크다운→LaTeX 변환 규칙(저널 템플릿, Pandoc 필터, `md2tex.sh`)은 `paper/` 한 곳에 있다.
컴파일 서버와 git-service(latexdiff)는 같은 스크립트를 쓴다.

## 처음 설치

```bash
cd deploy
cp .env.example .env
# .env 를 채운다. 필수 값:
#   OVERLEAF_INVITE_TOKEN_SECRET  (openssl rand -base64 32)
#   SERVICE_TOKEN                 (openssl rand -hex 32)
#   ANTHROPIC_API_KEY / OPENAI_API_KEY (쓸 것만)
./build.sh            # 처음 빌드는 오래 걸린다 (webpack 빌드, TeX Live 패키지 설치)
docker compose up -d
```

- `docker buildx`가 필요하다. Linux에서는 `docker-buildx-plugin` 패키지로 설치한다.
- 첫 관리자 계정은 `http://<서버>:8080/launchpad`에서 만든다.
- 출판사 클래스 파일(ieeeaccess.cls 등)은 `overleaf/texmf/README.md`를 보고 넣는다.
  넣지 않으면 IEEEtran이나 article로 대신 컴파일한다.

## 학교 밖에서 접속할 때 (HTTPS)

`overleaf`는 기본으로 `127.0.0.1:8080`에만 열린다. 앞에 Nginx를 두고 HTTPS를 붙인다.

```nginx
server {
  listen 443 ssl http2;
  server_name paper.example.ac.kr;
  ssl_certificate     /etc/letsencrypt/live/paper.example.ac.kr/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/paper.example.ac.kr/privkey.pem;
  client_max_body_size 500m;   # OVERLEAF_MAX_UPLOAD_MB 와 맞춘다
  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;     # 실시간 편집(websocket)
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 10m;
  }
}
```

`.env`에서는 `OVERLEAF_SITE_URL=https://paper.example.ac.kr`, `OVERLEAF_BEHIND_PROXY=true`, `OVERLEAF_SECURE_COOKIE=true`로 둔다.

## 단어 뜻과 문단 해석 (PaperReviewer 방식)

[PaperReviewer](https://github.com/stmoon/PaperReviewer) 의 읽기 도움을 Overleaf 안에 넣었다.
해석은 PDF 에서 글을 뽑지 않고 **원고(LaTeX/Markdown) 문장**으로 만든다(더 빠르고 정확하다).
문서를 열면 ai-gateway 가 문장마다 한국어 번역과 어려운 단어 뜻, 논문 단어 목록(제목·초록 문맥)을 미리 준비한다
(`prep.py` 와 같은 방식).

해석은 **프로젝트 안 `reading.md`** 에 Markdown 으로 저장된다. 원고 문장(`> ...`)마다 번역과
어려운 단어(`- **단어**: 뜻`), 끝에 논문 단어 목록이 있다.

- 문서를 열면 이 파일을 바로 읽어 쓰므로 AI 를 다시 부르지 않는다.
- 글을 고치면 5초 뒤 파일에 없는 문장·단어만 준비해 합치고, 원고에서 사라진 문장은 지운다.
- 번역을 직접 고치면 고친 것을 그대로 쓴다.
- 파일이 프로젝트에 있으므로 Git 커밋과 zip 받기에도 함께 들어간다(컴파일에는 쓰이지 않는다).
- ai-gateway 의 `ai-usage` 볼륨 `prep/<프로젝트 ID>.json` 은 준비하는 동안 쓰는 작업 공간이다.

- **Ctrl(⌘)+마우스** (편집기와 PDF 모두): 단어 바로 아래 말풍선에 뜻.
- **아래 "문단 해석" 패널**: 맨 위 한 줄에 편집기·PDF 에서 누른 문장의 번역이 나오고, 그 아래에
  편집기 커서가 있는 문단(또는 PDF 에서 누른 문장의 원고 문단)의 한국어 해석만 이어서 나온다(영문 없이).
  PDF 문장은 앞뒤 단어로 원고 문장을 찾는다 (편집기에 열린 파일 안에서). 번역을 누르면 편집기에서 그 문장으로 간다. 위 경계를 끌어 높이를 바꾸고 `접기`로 접는다.
- **Ctrl(⌘)+Shift+Enter**: 마우스가 있는 쪽(원고 또는 PDF)을 전체 화면으로. 다시 누르면 나란히 보기로 돌아온다.
- **Ctrl+Alt+L** (맥은 Ctrl+Option+L): 화면 전체를 검정 바탕 ↔ 흰 바탕으로 바꾼다. 전체 테마와 편집기 테마를 함께 바꾸고 계정에 저장한다.
- **Ctrl+B**: 왼쪽 탭(파일 목록·검색 등)을 닫고, 다시 누르면 연다. 맥은 굵게가 ⌘+B 라 겹치지 않는다. Windows·Linux 에서는 Ctrl+B 굵게 대신 이 동작을 한다.
- **Ctrl(⌘) + `+` / `-`**: 원고 편집기(Code·Visual) 글자만 한 칸씩 키우고 줄인다 (설정의 글자 크기 10~24px, 계정에 저장). 브라우저 전체 확대(메뉴까지 커짐)는 막는다. Ctrl(⌘)+0 은 브라우저 확대 되돌리기 그대로.
- **넓은 화면에서 Visual**: 전체 화면이나 왼쪽 탭을 닫아 편집기가 넓어지면, 글자와 그림·표·알고리즘을 폭에 맞게 키워 화면을 채운다 (최대 2.4배). 나란히 보기에서는 그대로다.
- **바뀐 곳 색 표시 (Git)**: 편집기(Code·Visual)에 마지막 커밋 이후 바뀐 곳을 색으로 보인다. 새로 넣은 줄은 초록, 고친 줄은 노랑(바뀐 단어는 진하게), 지운 글은 빨간 취소선. Git 패널 기록은 커밋 메시지만 보이고, 커밋을 누르면 그 커밋 이후 바뀐 곳으로 기준이 바뀐다(다시 누르면 마지막 커밋). 패널의 체크로 끌 수 있다.
- **Ctrl+Alt+M** (맥은 Ctrl+Option+M): 어디서든 코멘트를 단다. 편집기에서 글을 골랐으면 그 글에, PDF 에서 글을 끌어 골랐거나 문장을 눌러 두었으면 원고의 그 글(문장)에, 아니면 커서가 있는 문장에 단다. 단 코멘트는 PDF 에도 노란색으로 칠해지고, 그것을 누르면 편집기에서 그 코멘트로 가고 검토 패널이 열린다(지금 편집기에 열린 파일의 코멘트만).
- **장절 구조 보기**: 편집기나 PDF 에서 장절 제목(\section 등)을 누르면 아래 패널에 그 장절의 하위 제목과 문단마다 그 문단의 역할(예: 기존 방식의 문제, 해결 방안, 가정)을 짧게 보인다. 요약은 Claude 에 한 번 묻고 브라우저에 기억한다(문단 글이 같으면 다시 묻지 않는다). 항목 앞의 문단 번호(P3 등)나 항목을 누르면 편집기와 PDF 가 함께 그 문단으로 간다. 문장을 누르면 다시 문단 해석으로.
- **문단 번호 (P1, P2, …)**: 편집기에 열린 파일의 본문 문단을 앞에서부터 세어 편집기 문단 첫머리와 PDF 문단 왼쪽에 작게 붙인다. 편집기의 번호를 누르면 PDF 가, PDF 의 번호를 누르면 편집기가 그 문단으로 간다. **Ctrl+Alt+P** 로 보이기·숨기기.
- **활성 창 표시**: 마지막으로 누른 쪽(LaTeX 편집기 또는 PDF)에 초록 테두리. **Alt(⌥)+←** 는 LaTeX 편집기, **Alt(⌥)+→** 는 PDF 를 고른다(맥에서 편집기의 ⌥+←/→ 단어 단위 이동 대신 이 동작을 한다). **Ctrl(⌘)+＋/−** 는 테두리가 있는 쪽을 키우고 줄인다. PDF 는 너비 맞춤을 100% 로 한 단계(50~400%)로 움직이고, 100% 로 돌아오면 다시 너비 맞춤이 된다(Ctrl+0 도 너비 맞춤).
- **번역 문체**: 직역 대신 한국 연구자가 한 번에 알아듣는 글로 번역한다(번역투 표현을 피하고 자리 잡힌 한국어 용어를 쓴다). 번역 방식이 바뀌면(reading.md 머리말의 `번역 vN`) 예전 번역은 버리고 다시 만든다.
- PDF 더블클릭(소스로 이동)과 글 선택은 그대로다. 아직 준비되지 않은 문장은 패널의 `바로 번역`으로 묻는다.

## Visual 편집기, 댓글, 한글 PDF

- **Visual 편집기를 PDF 처럼**
  - `\cite{}` 는 `[1]`, `\ref`/`\eqref` 는 `I`, `(8)`, `IV-D` 처럼 PDF 와 같은 번호로 보인다
    (컴파일 결과 `output.aux`). 번호 붙는 수식은 줄마다 오른쪽에 `(n)` 이 붙는다.
  - table 은 HTML 표로, algorithm 은 번호 매긴 줄과 들여쓰기로, figure 는 원고에 쓰인 그림 파일과
    캡션으로 원고에서 직접 그린다. 누르면 LaTeX 원문이 나온다.
  - IEEE 키워드 환경은 `Index Terms—…` 로 보인다.
  - `\setlength`, `\setcounter`, `\renewcommand`, `\Needspace`, `\vspace`, `\interlinepenalty=…` 처럼
    배치만 바꾸는 줄은 감춘다(커서가 들어가면 보인다). `\paperfigure{그림.pdf}{캡션}{fig:..}` 처럼
    그림 파일을 받는 사용자 명령은 그림으로, `\appendix[제목]` 은 Appendix 제목으로 그린다.
  - 본체 연결 고리는 `frontend/js/features/source-editor/extensions/visual/paper-visual-hooks.ts` 다.
- **문장 클릭:** 편집기나 PDF 에서 문장을 누르면 그 문장을 칠하고, 번역은 아래 패널 맨 위 한 줄에 나온다.
- **댓글:** 커뮤니티 판에 빠진 댓글 서버 경로(`/threads`, `/thread/:id/messages` 등)를
  `modules/paper-assistant/app/src/ReviewController.mjs` 가 chat 서비스·document-updater 로 이어 준다.
- **한글 PDF**
  - PDF 위 `[영문] [한글]` 탭으로 바꿔 본다.
  - `한글 PDF 자동 생성` 을 켜면(프로젝트마다, 기본 끔) 컴파일할 때
    `reading.md` 번역으로 원고 문장을 바꾼 사본을 kotex 로 한 번 더 컴파일해 `output-ko.pdf` 를 만든다
    (CLSI `KoreanPdfManager.js`).
  - 컴파일 시간이 두 배쯤 걸린다. 번역이 없는 문장과 제목·캡션은 영어로 남는다.

## Claude 연결 (MCP)

Claude Code·Claude Desktop 이 이 Overleaf 에 MCP 로 바로 붙는다
(`modules/paper-assistant/app/src/McpController.mjs`, Streamable HTTP `POST /mcp`).

1. 로그인한 뒤 `https://<주소>/paper/mcp` 에서 `새 토큰 만들기` (토큰은 그때 한 번만 보인다).
2. 화면에 나온 명령을 실행:
   `claude mcp add --transport http --scope user overleaf https://<주소>/mcp --header "Authorization: Bearer <토큰>"`
   (Claude Desktop 은 같은 화면의 `mcp-remote` 설정을 쓴다)

도구 (논문 작성 보조: "링크 → 목차 → 문단 읽기 → 고치기 → 컴파일" 순서로 쓰게 안내한다):

| 도구 | 하는 일 |
|---|---|
| `resolve_project_url` | 프로젝트 링크 → id·이름·내 권한·루트 문서. 다른 도구의 `project_id` 에도 링크를 그대로 넣어도 된다 |
| `get_outline` | 절 번호(1, 3.2, A)·제목, 문단마다 P 번호(편집기·PDF 와 같다, `\input` 파일까지 논문 전체에서 이어 센다)·절 안 번호·줄 범위. `\input`·`\include` 를 따라간다 |
| `read_paragraph` | `{section:"3.2", p:2}` / `{section, local}` / `{p, file}` 로 문단 원문 |
| `replace_paragraph` | 문단만 바꾼다. `original`(읽은 글)이 지금 글과 다르면 거절(그사이 사람이 고친 경우) |
| `locate_pdf` | PDF 쪽(과 높이 y) → 그 쪽의 문단들을 읽는 순서로 (컴파일 후 서버 SyncTeX) |
| `list_projects` `list_files` `read_file` `write_file` `edit_file` `compile` `get_reading` | 예전 그대로 |

- 문단 나누기는 편집기(`frontend/js/util/prep-text.ts`)와 같은 규칙을 서버(`PaperOutline.mjs`)에 옮겼다.
  둘이 어긋나지 않는지 `test/unit/src/PaperOutline.test.mjs` 가 같은 글로 비교한다.
- "3.2절 P2": 그 절 안에 편집기 번호 P2 문단이 있으면 그것, 없으면 절 안 둘째 문단.
- 권한은 토큰 주인의 Overleaf 권한과 같다. 쓴 내용은 열려 있는 편집기에 바로 반영된다.
- 개인 토큰은 `users.paperMcpTokens` 에 SHA-256 으로만 저장하고, 같은 화면에서 모두 지울 수 있다
  (claude.ai·ChatGPT 연결도 함께 끊는다).

### claude.ai · ChatGPT 커넥터 (OAuth 2.1)

자비스 MCP 와 같은 구조: 바깥 관문 하나만 Cloudflare 임시 터널로 인터넷에 연다.

```
claude.ai/ChatGPT ─https─▶ xxx.trycloudflare.com ─▶ cloudflared(이 맥) ─▶ mcp-edge(nginx, 127.0.0.1:8780) ─▶ overleaf
```

- 관문(`mcp-edge/nginx.conf`)이 넘기는 주소: `/mcp`, `/.well-known/oauth-protected-resource[/mcp]`,
  `/.well-known/oauth-authorization-server[/mcp]`, `/oauth/register`, `/oauth/token`, `/oauth/authorize`.
  나머지(로그인, 편집기, 프로젝트, 파일 다운로드…)는 모두 404. 쿠키는 지우고 넘긴다.
- OAuth(`McpOAuth.mjs`): 동적 클라이언트 등록, PKCE(S256) 필수, 공개 클라이언트.
  `/oauth/authorize` 는 tailnet 주소의 동의 화면(`/oauth/consent`, 로그인·CSRF)으로 넘긴다 →
  **허용은 Tailscale 이 켜진 기기에서만 할 수 있다.** 코드 10분·한 번, 접근 토큰 1시간, 갱신 토큰 60일(쓸 때마다 바뀜).
  저장: `paperMcpOAuthClients`, `paperMcpOAuthCodes`, `paperMcpOAuthTokens`(SHA-256, 만료 TTL 색인).
- 켜기: `docker compose up -d mcp-edge` → `./mcp-tunnel.sh install` → 나온 주소를
  claude.ai 설정 → 커넥터 → 사용자 지정 커넥터 추가 (ChatGPT 는 설정 → 커넥터 → 개발자 모드).
  끄기: `./mcp-tunnel.sh uninstall`.
- 임시 터널은 cloudflared 가 다시 뜨면 주소가 바뀐다 → 커넥터를 새 주소로 다시 추가한다 (`./mcp-tunnel.sh url`).
  고정 주소가 필요하면 Cloudflare 계정의 이름 있는 터널로 바꾼다.

## 업로드 크기

압축 프로젝트(zip)·파일 업로드 한도는 `.env`의 `OVERLEAF_MAX_UPLOAD_MB`(기본 500)로 정한다.
웹 설정, 컨테이너 안 nginx, history-v1 파일 한도가 모두 이 값을 따른다.
바꾼 뒤에는 `docker compose up -d`로 컨테이너를 다시 만든다.

- 앞단에 Nginx를 둘 때는 그 Nginx의 `client_max_body_size`도 같은 값 이상으로 올린다.
- Git 커밋에는 파일 하나가 `PAPER_GIT_MAX_FILE_MB`(기본 20)보다 크면 빠진다. 큰 데이터 파일은 커밋에서 제외된다는 뜻이다.

## 업데이트

```bash
git pull
./build.sh                 # 전체
docker compose up -d
```

바뀐 부분만 빌드할 때:

| 바꾼 곳 | 명령 |
|---|---|
| `services/web` (화면·편집기·paper-assistant 모듈) | `./build.sh ce && ./build.sh overleaf` |
| `deploy/overleaf`, `paper/` (Pandoc·템플릿·TeX 패키지) | `./build.sh overleaf` |
| `services/ai-gateway`, `services/git-service` | `./build.sh services` |

`./build.sh overleaf` 는 이미 만든 `paper/overleaf-ce` 위에 얹기만 하므로 웹 코드 변경이 들어가지 않는다.

## 개발

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

- `paper/`(템플릿·필터)와 두 Node 서비스는 소스가 마운트된다. 고치면 바로 반영된다.
- 편집기 화면(`services/web/modules/paper-assistant`)과 컴파일 서버(`services/clsi`)는 이미지를 다시 빌드해야 한다.
- 단위 테스트:
  - `services/ai-gateway`, `services/git-service`: `node --test`
  - CLSI: `cd services/clsi && yarn vitest --config ./vitest.config.unit.cjs run test/unit/js/MarkdownManager.test.js`
  - web 모듈: `cd services/web && yarn vitest run modules/paper-assistant/test/unit/src`
  - 템플릿 변환만 확인: `paper/bin/md2tex.sh paper/examples/main.md /tmp/out.tex`

## 백업

볼륨 `overleaf-data`, `mongo-data`, `redis-data`, `git-repos`가 백업 대상이다.

```bash
docker compose exec mongo mongodump --archive=/data/db/backup.archive
docker run --rm -v paper-overleaf_git-repos:/repos -v "$PWD":/backup alpine \
  tar czf /backup/git-repos-$(date +%F).tgz -C /repos .
```

## 라이선스

Overleaf는 AGPL-3.0이다. 연구실 안에서만 쓰면 문제없다.
외부 사용자에게 서비스로 제공하면, 수정한 코드(이 저장소)를 공개해야 한다.
