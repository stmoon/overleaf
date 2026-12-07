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
| `paper-reviewer` | PDF 읽기: 단어 뜻(Ctrl+마우스), 문장 해석(문장 클릭), 단어장 | [PaperReviewer](https://github.com/stmoon/PaperReviewer) 그대로 (`deploy/paper-reviewer/`) |
| `grobid` | PaperReviewer 의 PDF 구조 분석 | 공식 이미지 |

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

## 단어 뜻과 PDF 읽기 (PaperReviewer 방식)

- **편집기 Ctrl(⌘)+마우스**: 문서를 열면 ai-gateway 가 원고의 단어와 문장에 대해 뜻을 미리 만든다
  (PaperReviewer `prep.py` 와 같은 방식: 문장별 어려운 단어 + 제목·초록 문맥의 논문 단어 목록).
  Ctrl 을 누른 채 단어 위로 가면 서버에 묻지 않고 바로 단어 아래 말풍선으로 보여준다.
  아직 준비되지 않은 단어만 0.3초 뒤 실시간으로 묻는다. 글을 고치면 5초 뒤 새 단어·문장만 더 준비한다.
  결과는 `ai-usage` 볼륨의 `prep/<프로젝트 ID>.json`.
- **PDF 읽기**: PDF 미리보기 오른쪽 아래 "PaperReviewer로 읽기" 버튼이 지금 PDF 를 PaperReviewer 에 올리고
  새 탭으로 연다. 단어 뜻·문장 해석·단어장·질문은 PaperReviewer 기능 그대로다. 같은 PDF 는 같은 논문으로 열린다.
  PaperReviewer 는 로그인 기능이 없으므로 tailnet 안에서만 연다:

  ```bash
  tailscale serve --bg --https=8444 http://127.0.0.1:8000
  # .env
  PAPER_REVIEWER_PUBLIC_URL=https://<기기>.<tailnet>.ts.net:8444
  PAPER_REVIEWER_HOSTS=<기기>.<tailnet>.ts.net
  ```

  PaperReviewer 버전은 `build.sh` 의 `PAPER_REVIEWER_REF`(커밋)로 고정한다. 새 버전: `PAPER_REVIEWER_REF=<커밋> ./build.sh reviewer`.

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
| PaperReviewer 버전 | `./build.sh reviewer` |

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
