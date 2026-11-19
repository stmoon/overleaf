import fs from 'node:fs'
import { createServer, loadConfig } from './app.js'

const config = loadConfig(process.env)
fs.mkdirSync(config.reposDir, { recursive: true })
const server = createServer(config)
server.listen(config.port, () => {
  console.log(`git-service listening on :${config.port} (repos: ${config.reposDir}, auth: ${config.token ? 'on' : 'off'})`)
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
