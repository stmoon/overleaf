# git-service

Overleaf CE 프로젝트마다 Git 저장소 하나를 유지하는 작은 서비스. 웹 서버 모듈이
커밋 시점에 프로젝트 **전체 스냅샷**을 보내면 커밋하고, 로그·diff·브랜치·latexdiff
PDF·원격 push 를 제공한다. 의존성 없음(Node.js ≥ 20, ESM, `git` CLI 사용).

## 실행

```sh
npm start          # node index.js
npm test           # node --test
```

| 환경변수 | 기본값 | 설명 |
|---|---|---|
| `PORT` | `3090` | |
| `REPOS_DIR` | `/var/lib/git-service/repos` | `<REPOS_DIR>/<projectId>` 에 non-bare 저장소 |
| `GIT_SERVICE_TOKEN` | (없음) | 설정 시 `/health` 외 모든 요청에 `X-Service-Token` 헤더 필요(아니면 401) |
| `MD2TEX` | `/paper/bin/md2tex.sh` | `md2tex.sh INPUT.md OUTPUT.tex`, 실패 시 exit≠0 + stderr |
| `LATEXMK` / `LATEXDIFF` | `latexmk` / `latexdiff` | |
| `DIFF_TIMEOUT_MS` | `120000` | latexdiff 전체 파이프라인 제한 시간 |
| `PUSH_TIMEOUT_MS` | `60000` | `git push` 제한 시간 |
| `ALLOW_FILE_REMOTES` | `false` | `file:///` 원격 허용(테스트용) |

## 동작 요약

- projectId 는 `/^[0-9a-f]{24}$/`, 파일 경로는 상대경로·`..`/`.`/빈 세그먼트 금지·`.git` 세그먼트 금지·제어문자/백슬래시 금지 → 위반 시 400.
- 저장소는 첫 커밋 때 `main` 으로 생성. 프로젝트별 in-process 큐로 모든 작업 직렬화.
- 커밋/프리뷰는 임시 인덱스(`GIT_INDEX_FILE`) + `hash-object` + `write-tree` 로 트리를 만든다.
  스냅샷 == 트리 이므로 `.gitignore` 에 영향받지 않고, 없는 파일은 삭제로 기록된다.
  프리뷰는 브랜치·인덱스·워킹트리를 건드리지 않는다(저장소가 없으면 임시 bare 저장소에서 계산).
- 커밋은 `-c user.name/-c user.email` (author = committer). `core.quotepath=false`.
- 호스트 git 설정은 무시(`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`), `protocol.ext.allow=never`.
- 원격 URL 의 자격증명은 응답·로그·에러 메시지에서 `https://***@host/...` 로 마스킹.

## API

모든 응답은 JSON(latexdiff 제외), 에러는 `{error}` (+부가 필드). 요청 본문 최대 100MB.

| 메서드 · 경로 | 요청 | 응답 |
|---|---|---|
| `GET /health` | | `{ok:true}` (인증 불필요) |
| `POST /projects/:id/commit` | `{branch?, message, author:{name,email}, files:[{path, content(base64)}]}` | `{commit, branch, changed:[{path,status:'A'\|'M'\|'D'}], stats:{insertions,deletions}}` 또는 `{noChanges:true, branch, commit}` |
| `POST /projects/:id/preview` | `{branch?, files}` | `{changed, files:[{path,status,binary,hunks:[{header, lines:[{type:'add'\|'del'\|'ctx', text, oldNo, newNo}]}]}]}` |
| `GET /projects/:id/log?branch=&limit=50&path=` | | `{commits:[{hash, shortHash, message, author:{name,email}, date, parents}]}` (저장소 없으면 `[]`) |
| `GET /projects/:id/branches` | | `{current, branches:[{name, commit, date}]}` |
| `POST /projects/:id/branches` | `{name, from?}` | 201 `{name, commit}` (중복 409) |
| `DELETE /projects/:id/branches/:name` | (이름은 URL 인코딩, `feature%2Fx`) | `{deleted, commit}` (현재 브랜치면 409) |
| `POST /projects/:id/checkout` | `{branch}` | `{branch, ref, commit, files}` (=snapshot) |
| `GET /projects/:id/snapshot?ref=` | | `{ref, commit, files:[{path, content}]}` |
| `GET /projects/:id/diff?from=&to=&path=&branch=` | | `{from, to, changed, files}` — `to` 기본 브랜치 tip(HEAD), `from` 기본 `to~1`(루트 커밋이면 빈 트리, `from:null`) |
| `POST /projects/:id/latexdiff[?format=tex]` | `{from, to, mainFile}` | `application/pdf` (또는 `text/plain` diff.tex). 실패 시 422 `{error, log}` |
| `PUT /projects/:id/remote` | `{url}` (https/ssh/`user@host:path`) | `{url(마스킹)}` |
| `GET /projects/:id/remote` | | `{url(마스킹) \| null}` |
| `POST /projects/:id/push` | `{branch?}` | `{ok:true, branch, output}` / 실패 502 `{ok:false, error, output}` |

커밋 시 `branch` 가 없으면 현재 브랜치. 존재하지 않는 브랜치면 현재 HEAD 에서 만들어 그 위에
커밋한다(현재 브랜치는 바뀌지 않음; 현재 브랜치 전환은 `/checkout`).

latexdiff: 두 ref 를 `git archive` 로 임시 디렉터리에 풀고, `mainFile` 이 `.md` 면 각 디렉터리에서
`$MD2TEX <dir>/<main>.md <dir>/<main>.tex` 실행 → `latexdiff --flatten old.tex new.tex` 결과를
**new** 쪽 main 파일 옆 `diff.tex` 로 저장 → 그 디렉터리에서
`latexmk -pdf -interaction=batchmode -f diff.tex`. `-f` 로 PDF 가 나오면 latexmk 종료코드와 무관하게 반환.

## Docker

빌드 컨텍스트는 **모노레포 루트**다. `services/git-service/` 를 `/app` 으로,
`paper/` (pandoc 템플릿 + `bin/md2tex.sh`) 를 `/paper` 로 복사한다.

```sh
docker build -f services/git-service/Dockerfile -t overleaf-git-service .
docker run -p 3090:3090 -e GIT_SERVICE_TOKEN=... -v git-repos:/var/lib/git-service/repos overleaf-git-service
```

이미지는 `debian:bookworm-slim` + `node:22-bookworm-slim` 의 node 바이너리, git, pandoc,
latexdiff, latexmk, TeX Live(recommended/extra/publishers/science/fonts-recommended/bibtex-extra),
비루트 사용자 `gitsvc`(uid 1001).
