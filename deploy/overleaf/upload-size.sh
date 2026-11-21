#!/bin/sh
# 업로드 한도를 OVERLEAF_MAX_UPLOAD_MB 하나로 맞춘다.
#  - 컨테이너 안 nginx 의 client_max_body_size
#  - history-v1 의 파일(blob) 한도 MAX_FILE_UPLOAD_SIZE (바이트, 기본 50MB)
# (200_nginx_config_template.sh 다음, 서비스들이 뜨기 전에 실행된다)
set -e
mb="${OVERLEAF_MAX_UPLOAD_MB:-500}"
case "$mb" in *[!0-9]*|'') echo "OVERLEAF_MAX_UPLOAD_MB 가 숫자가 아닙니다: $mb" >&2; exit 1 ;; esac
printf '%s' $((mb * 1024 * 1024)) > /etc/container_environment/MAX_FILE_UPLOAD_SIZE
sed -i "s/client_max_body_size [0-9]*[kKmMgG]\?;/client_max_body_size ${mb}m;/" /etc/nginx/nginx.conf
nginx -t
service nginx reload
