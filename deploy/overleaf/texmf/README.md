# 출판사 LaTeX 클래스 넣는 곳

여기에 넣은 파일은 Overleaf 이미지의 `texmf-local` 에 복사된다 (git-service 에도 마운트되어
latexdiff PDF 도 같은 양식으로 나온다). 출판사 배포 파일은 라이선스상 저장소에 넣지 않았다.

| 저널 | 넣을 파일 | 받는 곳 |
| --- | --- | --- |
| IEEE Access | `ieeeaccess.cls` 와 템플릿에 딸린 로고·`.sty` | IEEE Access 저자 센터의 LaTeX 템플릿 |
| IEEE Sensors Journal | `ieeecolor.cls`, `Sensors.sty` | IEEE Sensors Journal 저자 안내의 LaTeX 템플릿 |
| MDPI (Drones 등) | `Definitions/` 폴더 통째로 (`Definitions/mdpi.cls` 가 되도록) | MDPI LaTeX 템플릿 zip |

파일이 없으면 각 템플릿이 자동으로 대체 양식을 쓴다.

- IEEE Access / Sensors → `IEEEtran` (journal)
- MDPI → `article` + natbib

넣은 뒤에는 `./build.sh` 로 이미지를 다시 만들고 `docker compose up -d` 로 재시작한다.
