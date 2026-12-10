import { defineConfig, type Plugin } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const dataRoot = path.join(root, 'data')

function serveData(): Plugin {
  const handler = (req: { url?: string }, res: { setHeader: Function; end: Function }, next: Function) => {
    try {
      let u = (req.url ?? '/').split('?')[0] ?? '/'
      if (u.startsWith('/data/')) u = u.slice(5)
      if (!u.startsWith('/')) u = `/${u}`
      const file = path.normalize(path.join(dataRoot, u))
      if (!file.startsWith(dataRoot)) return next()
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next()
      const type = file.endsWith('.png') ? 'image/png'
        : file.endsWith('.svg') ? 'image/svg+xml'
        : 'application/json; charset=utf-8'
      res.setHeader('Content-Type', type)
      res.end(fs.readFileSync(file))
    } catch {
      next()
    }
  }
  const walk = (dir: string, emit: (rel: string, abs: string) => void) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name)
      if (ent.isDirectory()) walk(abs, emit)
      else if (ent.isFile()) emit(path.relative(dataRoot, abs).split(path.sep).join('/'), abs)
    }
  }
  return {
    name: 'serve-data',
    configureServer(server) {
      server.middlewares.use('/data', handler as never)
    },
    configurePreviewServer(server) {
      server.middlewares.use('/data', handler as never)
    },
    generateBundle() {
      walk(dataRoot, (rel, abs) => {
        this.emitFile({ type: 'asset', fileName: `data/${rel}`, source: fs.readFileSync(abs) })
      })
    },
  }
}

export default defineConfig({
  plugins: [serveData()],
  server: { host: '0.0.0.0', port: 5173 },
  preview: { host: '0.0.0.0', port: 4173 },
})
