# PaperReviewer(https://github.com/stmoon/PaperReviewer)를 고치지 않고 그대로 담는 이미지.
# 원본 compose 는 app/, web/ 을 볼륨으로 붙이지만, 배포용이라 이미지 안에 복사한다.
# 빌드 컨텍스트: build.sh 가 받아 둔 deploy/paper-reviewer/src (PaperReviewer 저장소)
FROM python:3.12-slim
WORKDIR /app
COPY app/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app /app
COPY web /web
ENV PR_DATA_DIR=/data \
    PR_WEB_DIR=/web \
    CLAUDE_CONFIG_DIR=/data/claude-home
CMD ["uvicorn", "paperreviewer.main:app", "--host", "0.0.0.0", "--port", "8000"]
