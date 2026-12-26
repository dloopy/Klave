// Dev server only: lets the recorder page (tools/recorder/) write its clips into test-audio/,
// so a take lands in the project without downloading and moving files by hand.
import fs from 'node:fs'
import path from 'node:path'

const SAFE = /^[a-z0-9][a-z0-9._-]{0,80}\.(wav|json)$/
const MAX_BYTES = 64 * 1024 * 1024 // a 25 s clip is under 5 MB

// Only the recorder page may write. Any other site open in the same browser could otherwise post
// here: the custom header can't be sent cross-site without a preflight this server never answers,
// and the origin, when the browser gives one, must be this server's own.
function fromRecorder(req) {
  if (req.method !== 'POST' || req.headers['x-klave-recorder'] !== '1') return false
  const { origin, host } = req.headers
  return !origin || (URL.canParse(origin) && new URL(origin).host === host) // a sandboxed page says "null"
}

export function recorderSave() {
  return {
    name: 'klave-recorder-save',
    apply: 'serve',
    configureServer(server) {
      const dir = path.join(server.config.root, 'test-audio')
      // Returned, so it goes behind Vite's own checks: those turn away a request that reached this
      // machine under somebody else's domain name.
      return () => server.middlewares.use('/__recorder/save', (req, res) => {
        const name = new URL(req.url, 'http://x').searchParams.get('name') ?? ''
        if (!fromRecorder(req) || !SAFE.test(name)) {
          res.statusCode = 403
          res.end('refused')
          return
        }
        const chunks = []
        let size = 0
        req.on('data', (chunk) => {
          size += chunk.length
          if (size > MAX_BYTES) {
            res.statusCode = 413
            res.end('too large')
            req.destroy()
            return
          }
          chunks.push(chunk)
        })
        req.on('end', () => {
          if (size > MAX_BYTES) return
          fs.mkdirSync(dir, { recursive: true })
          fs.writeFileSync(path.join(dir, name), Buffer.concat(chunks))
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ saved: `test-audio/${name}` }))
        })
      })
    },
  }
}
