// Dev server only: lets the recorder page (tools/recorder/) write its clips into test-audio/,
// so a take lands in the project without downloading and moving files by hand.
import fs from 'node:fs'
import path from 'node:path'

const SAFE = /^[a-z0-9][a-z0-9._-]{0,80}\.(wav|json)$/

export function recorderSave() {
  return {
    name: 'klave-recorder-save',
    apply: 'serve',
    configureServer(server) {
      const dir = path.join(server.config.root, 'test-audio')
      server.middlewares.use('/__recorder/save', (req, res) => {
        const name = new URL(req.url, 'http://x').searchParams.get('name') ?? ''
        if (req.method !== 'POST' || !SAFE.test(name)) {
          res.statusCode = 400
          res.end('bad request')
          return
        }
        const chunks = []
        req.on('data', (chunk) => chunks.push(chunk))
        req.on('end', () => {
          fs.mkdirSync(dir, { recursive: true })
          fs.writeFileSync(path.join(dir, name), Buffer.concat(chunks))
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ saved: `test-audio/${name}` }))
        })
      })
    },
  }
}
