import { createServer, loadConfig } from './app.js'

const config = loadConfig(process.env)
const server = createServer(config)

server.listen(config.port, config.host, () => {
  console.log(
    `[ai-gateway] listening on ${config.host}:${config.port} ` +
      `(anthropic: ${config.anthropicKey ? config.anthropicModel : 'off'}, ` +
      `openai: ${config.openaiKey ? config.openaiModel : 'off'}, ` +
      `auth: ${config.serviceToken ? 'token' : 'NONE'})`
  )
})

function shutdown(signal) {
  console.log(`[ai-gateway] ${signal} received, shutting down`)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 10000).unref()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
