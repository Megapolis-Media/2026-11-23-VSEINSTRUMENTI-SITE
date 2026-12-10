import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAdminAuth, generateAdminPassword } from '../server/admin-auth.mjs'
import { createApi, json, problem } from '../server/api.mjs'
import { demoRadio } from '../server/demo-radio.mjs'
import { openStore } from '../server/store.mjs'
import { configureSupport, registerSupport } from '../server/support.mjs'

const root = fileURLToPath(new URL('../public/', import.meta.url))
const host = process.env.VI_HOST || '127.0.0.1'
const production = process.env.NODE_ENV === 'production'
const configuredPassword = process.env.ADMIN_PASSWORD
if ((host !== '127.0.0.1' || production) && !configuredPassword?.trim()) {
  throw new Error('ADMIN_PASSWORD is required for a production or non-loopback listener.')
}
const generatedPassword = configuredPassword?.trim() ? undefined : generateAdminPassword()
const data = resolve(process.env.VI_DATA_DIR || 'data')
const uploads = join(data, 'media')
const auth = createAdminAuth({ password: generatedPassword ?? configuredPassword, production })
const support = await configureSupport({ production })
const api = createApi(openStore(join(data, 'local.sqlite')), auth, { supportEnabled: Boolean(support) })
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.avif': 'image/avif', '.webp': 'image/webp',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav'
}

function send(request, response, size, type, read) {
  const range = request.headers.range?.match(/^bytes=(\d*)-(\d*)$/)
  const start = range ? (range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))) : 0
  const end = range?.[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (range && (start >= size || end < start)) {
    response.writeHead(416, { 'Content-Range': 'bytes */' + size }).end()
    return
  }
  const headers = { 'Content-Type': type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' }
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  response.writeHead(range ? 206 : 200, headers)
  if (request.method === 'HEAD' || !size) response.end()
  else read(start, end)
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  try {
    const url = new URL(request.url, 'http://localhost')
    if (support && (url.pathname === '/.well-known/support-bridge.json' || url.pathname.startsWith('/support-api/'))) {
      return support.routing(request, response)
    }
    if (url.pathname.startsWith('/api/')) return await api(request, response, url)
    if (!['GET', 'HEAD'].includes(request.method)) throw problem(405, 'Метод недоступен.')
    if (url.pathname === '/demo-radio.wav') {
      const audio = demoRadio()
      return send(request, response, audio.length, 'audio/wav', (start, end) => response.end(audio.subarray(start, end + 1)))
    }
    const media = url.pathname.startsWith('/media/')
    const directory = resolve(media ? uploads : root)
    const path = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(media ? 7 : 1))
    let file = resolve(directory, path)
    if (!media && ['admin', 'admin.html', 'admin-login.html'].some(name => file.toLowerCase() === join(directory, name).toLowerCase())) {
      response.setHeader('Cache-Control', 'no-store')
      response.setHeader('X-Frame-Options', 'DENY')
      file = join(directory, auth.authorized(request) ? 'admin.html' : 'admin-login.html')
    }
    if (!file.startsWith(directory + sep) || !mime[extname(file)]) throw problem(404, 'Файл не найден.')
    const metadata = await stat(file)
    if (!metadata.isFile()) throw problem(404, 'Файл не найден.')
    return send(request, response, metadata.size, mime[extname(file)], (start, end) => {
      const stream = createReadStream(file, { start, end })
      stream.on('error', () => response.destroy())
      response.on('close', () => stream.destroy())
      stream.pipe(response)
    })
  } catch (error) {
    if (response.headersSent) return response.destroy()
    const status = error.status || (error.code === 'ENOENT' ? 404 : 500)
    if (status === 500) console.error(error)
    json(response, { error: status === 500 ? 'Ошибка сервера. Попробуй ещё раз.' : error.message }, status)
  }
})

const portPosition = process.argv.indexOf('--port')
const port = Number(portPosition >= 0 ? process.argv[portPosition + 1] : process.env.PORT || 3026)
server.listen(port, host, () => {
  if (generatedPassword) console.log(`Пароль локальной админки: ${generatedPassword}`)
  console.log(`ВИ.FM — http://${host}:${server.address().port}/`)
  if (support) void registerSupport(support)
})
server.on('close', () => { if (support) void support.close() })
