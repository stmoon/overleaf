// 공식 CE 설정(/etc/overleaf/settings.js)을 그대로 쓰고, 논문 작성 기능 설정만 더한다.
const settings = require('/etc/overleaf/settings.js')

settings.paperAssistant = {
  aiGatewayUrl: process.env.AI_GATEWAY_URL || 'http://ai-gateway:3080',
  aiGatewayToken: process.env.AI_GATEWAY_TOKEN || '',
  gitServiceUrl: process.env.GIT_SERVICE_URL || 'http://git-service:3090',
  gitServiceToken: process.env.GIT_SERVICE_TOKEN || '',
  maxFileBytes:
    parseInt(process.env.PAPER_GIT_MAX_FILE_MB || '20', 10) * 1024 * 1024,
}

settings.markdown = {
  md2texPath: process.env.MD2TEX_PATH || '/paper/bin/md2tex.sh',
  timeoutMs: parseInt(process.env.MD2TEX_TIMEOUT_MS || '60000', 10),
}

// 업로드 크기 제한 (압축 프로젝트·파일 업로드). 기본 50MB → OVERLEAF_MAX_UPLOAD_MB
// 컨테이너 안 nginx 의 client_max_body_size 도 같은 값으로 맞춘다 (init 스크립트).
const maxUploadMb = parseInt(process.env.OVERLEAF_MAX_UPLOAD_MB || '500', 10)
settings.maxUploadSize = maxUploadMb * 1024 * 1024
// 큰 압축 파일은 풀고 저장하는 데 시간이 걸린다 (기본 2분 → 10분)
settings.projectUploadTimeout = parseInt(
  process.env.PROJECT_UPLOAD_TIMEOUT || '600000',
  10
)
// project-history 는 이보다 큰 파일을 기록에서 빈 파일(stub)로 남긴다 (기본 100MB)
settings.maxFileSizeInBytes = Math.max(
  settings.maxFileSizeInBytes || 0,
  settings.maxUploadSize
)

// 프로젝트 목록의 "새 프로젝트" 메뉴에 저널 양식 마크다운 논문 추가
settings.templateLinks = [
  { name: '마크다운 논문 — IEEE Access', url: '/paper/new?journal=ieee-access' },
  {
    name: '마크다운 논문 — IEEE Sensors Journal',
    url: '/paper/new?journal=ieee-sensors',
  },
  { name: '마크다운 논문 — MDPI Drones', url: '/paper/new?journal=mdpi-drones' },
  ...(settings.templateLinks || []),
]

module.exports = settings
