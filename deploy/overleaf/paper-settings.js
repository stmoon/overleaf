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
