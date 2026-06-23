import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import type { IncomingMessage, ServerResponse } from 'node:http'

// ─── Express-like req/res 어댑터 ─────────────────────────
type EReq = IncomingMessage & { query: Record<string, string>; body?: unknown }
type ERes = ServerResponse & {
  status: (code: number) => ERes
  json:   (data: unknown) => void
}

function adaptReqRes(req: IncomingMessage, res: ServerResponse) {
  const url   = new URL(req.url || '/', 'http://localhost')
  const query: Record<string, string> = {}
  url.searchParams.forEach((v, k) => { query[k] = v })

  const eReq = Object.assign(req, { query }) as EReq

  // POST body 파싱
  const bodyPromise = new Promise<unknown>(resolve => {
    if (req.method !== 'POST') return resolve(undefined)
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      try { resolve(JSON.parse(raw)) } catch { resolve(undefined) }
    })
  })

  let _status = 200
  const eRes = new Proxy(res, {
    get(target, prop) {
      if (prop === 'status') return (code: number) => {
        _status = code
        res.statusCode = code
        return eRes
      }
      if (prop === 'json') return (data: unknown) => {
        res.statusCode = _status
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(data))
      }
      if (prop === 'end') return (...args: Parameters<ServerResponse['end']>) => {
        res.statusCode = _status
        ;(res.end as Function)(...args)
      }
      const val = (target as Record<string | symbol, unknown>)[prop as string]
      return typeof val === 'function' ? val.bind(target) : val
    },
  }) as unknown as ERes

  return { eReq, eRes, bodyPromise }
}

// ─── API 핸들러 Vite 플러그인 ────────────────────────────
function apiPlugin(): Plugin {
  return {
    name: 'vite-plugin-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || ''
        if (!url.startsWith('/api/')) return next()

        const match = url.match(/^\/api\/([^?/]+)/)
        if (!match) return next()

        const name = match[1]
        try {
          const mod = await server.ssrLoadModule(`/api/${name}.js`)
          if (typeof mod.default !== 'function') return next()

          const { eReq, eRes, bodyPromise } = adaptReqRes(req, res)
          eReq.body = await bodyPromise
          await mod.default(eReq, eRes)
        } catch (err) {
          console.error(`[api/${name}]`, err)
          if (!res.headersSent) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: String(err) }))
          }
        }
      })
    },
  }
}

// ─── Vite 설정 ───────────────────────────────────────────
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  // API 핸들러가 process.env 로 키를 읽을 수 있게 주입
  process.env.FINNHUB_API_KEY = env.FINNHUB_API_KEY
  process.env.GROQ_API_KEY    = env.GROQ_API_KEY

  return {
    plugins: [react(), apiPlugin()],
    server:  { port: 5174 },
  }
})
