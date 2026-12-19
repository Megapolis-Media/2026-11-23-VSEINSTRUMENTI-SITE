import { randomUUID } from 'node:crypto'
import { readSettings, saveSettings, validText } from './store.mjs'
import { createArchive } from './archive.mjs'

const visitorId = /^[a-f0-9-]{36}$/
const adminPrefix = '/api/admin/'
const chatEnd = Date.parse('2027-01-01T00:00:00+03:00')
const initialMessage = 'Вместе в Новый год!'

export function json(response, data, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(data))
}

export function problem(status, message) {
  return Object.assign(new Error(message), { status })
}

async function body(request, limit) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw problem(413, 'Запрос слишком большой.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function input(request, limit = 1024 * 1024) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw problem(415, 'Ожидаются данные JSON.')
  const bytes = await body(request, limit)
  try {
    const value = JSON.parse(bytes)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    return value
  } catch {
    throw problem(400, 'Некорректный формат запроса.')
  }
}

function verifyOrigin(request) {
  const origin = request.headers.origin
  if (!origin) return
  const parsed = URL.parse(origin)
  if (!parsed || parsed.host !== request.headers.host) throw problem(403, 'Запрос с другого сайта отклонён.')
}

function visitor(request, response) {
  const value = request.headers.cookie?.match(/(?:^|;\s*)vi_visitor=([^;]+)/)?.[1]
  if (visitorId.test(value || '')) return value
  const id = randomUUID()
  const secure = request.socket.encrypted ? '; Secure' : ''
  response.setHeader('Set-Cookie', `vi_visitor=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${secure}`)
  return id
}

const publicChat = `
  SELECT c.id, c.name, c.message, c.created,
    c.owner = ? AS own, c.approved,
    c.reply AS replyId, r.name AS replyName, r.message AS replyMessage
  FROM chat c
  LEFT JOIN chat r ON c.reply = r.id AND r.approved = 1
  WHERE c.approved = 1 OR c.owner = ?
  ORDER BY c.id DESC LIMIT 100
`

function publicMessages(db, id, settings) {
  if (!settings.sections.chat) return []
  const rows = db.prepare(publicChat).all(id, id).reverse()
  const welcome = settings.text['chat-welcome'] || initialMessage
  return [{ id: 0, name: 'ВИ.FM', message: welcome, approved: 1 }, ...rows.map(row => (
    row.replyId === 0 ? { ...row, replyName: 'ВИ.FM', replyMessage: welcome } : row
  ))]
}

function syncQueue(db) {
  const endpoint = process.env.SHEETS_WEBHOOK_URL
  if (!endpoint) return () => Promise.resolve()
  let pending
  return () => {
    if (pending) return pending
    pending = (async () => {
      const rows = db.prepare('SELECT id, created, song FROM music WHERE synced = 0 ORDER BY created LIMIT 40').all()
      for (const row of rows) {
        const result = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...row, secret: process.env.SHEETS_WEBHOOK_SECRET || '' }),
          signal: AbortSignal.timeout(10000)
        })
        if (!result.ok || !(await result.json()).ok) throw new Error('Google Sheets не подтвердил запись')
        db.prepare('UPDATE music SET synced = 1 WHERE id = ?').run(row.id)
      }
    })().catch(() => console.error('Не удалось синхронизировать музыкальные заявки. Повторю автоматически.'))
      .finally(() => { pending = undefined })
    return pending
  }
}

export function createApi(db, auth, { uploads, supportEnabled = false } = {}) {
  const sync = syncQueue(db)
  const archive = createArchive(db, uploads, problem)
  if (process.env.SHEETS_WEBHOOK_URL) setInterval(sync, 30_000).unref()

  return async (request, response, url) => {
    const path = url.pathname
    const method = request.method
    const now = new Date().toISOString()
    const settings = readSettings(db)
    if (method !== 'GET') verifyOrigin(request)
    if (path === '/api/config' && method === 'GET') {
      return json(response, { ...settings, chatOpen: settings.chatOpen && Date.now() < chatEnd, supportEnabled })
    }
    if (path === '/api/music' && method === 'POST') {
      if (!settings.sections.music || settings.phase === 'after') throw problem(403, 'Приём музыкальных заявок завершён.')
      const data = await input(request)
      const song = validText(data.song, 240)
      const fresh = readSettings(db)
      if (fresh.phase === 'after' || !fresh.sections.music) throw problem(403, 'Приём музыкальных заявок завершён.')
      if (!song) throw problem(400, 'Укажи исполнителя и название песни.')
      if (!visitorId.test(data.id || '')) throw problem(400, 'Обнови страницу и повтори попытку.')
      db.prepare('INSERT OR IGNORE INTO music (id, created, song) VALUES (?, ?, ?)').run(data.id, now, song)
      void sync()
      return json(response, { ok: true }, 201)
    }
    if (path === '/api/chat') {
      const id = visitor(request, response)
      if (method === 'GET') return json(response, { messages: publicMessages(db, id, settings) })
      if (method === 'POST') {
        const data = await input(request)
        const fresh = readSettings(db)
        if (!fresh.chatOpen || !fresh.sections.chat || Date.now() >= chatEnd) throw problem(403, 'Чат закрыт для новых сообщений.')
        const name = validText(data.name, 60)
        const message = validText(data.message, 1000)
        if (!name || !message) throw problem(400, 'Укажи имя и напиши сообщение.')
        const reply = data.reply == null ? null : Number(data.reply)
        if (reply !== null && reply !== 0 && !db.prepare('SELECT 1 FROM chat WHERE id = ? AND approved = 1').get(reply)) {
          throw problem(409, 'Сообщение, на которое ты отвечаешь, уже недоступно.')
        }
        const last = db.prepare('SELECT created FROM chat WHERE owner = ? ORDER BY id DESC LIMIT 1').get(id)
        if (last && Date.now() - Date.parse(last.created) < 1800) throw problem(429, 'Подожди секунду и отправь сообщение снова.')
        db.prepare('INSERT INTO chat (owner, name, message, created, reply, approved) VALUES (?, ?, ?, ?, ?, ?)')
          .run(id, name, message, now, reply, Number(!fresh.moderate))
        return json(response, { pending: fresh.moderate, messages: publicMessages(db, id, fresh) }, 201)
      }
    }
    const chatItem = path.match(/^\/api\/chat\/(\d+)$/)
    if (chatItem && method === 'DELETE') {
      const id = visitor(request, response)
      const result = db.prepare('DELETE FROM chat WHERE id = ? AND owner = ?').run(Number(chatItem[1]), id)
      if (!result.changes) throw problem(404, 'Сообщение недоступно.')
      return json(response, { messages: publicMessages(db, id, settings) })
    }
    if (!path.startsWith(adminPrefix)) throw problem(404, 'Страница не найдена.')
    if (path === '/api/admin/login' && method === 'POST') {
      const status = auth.signIn(request, response, await input(request, 8 * 1024))
      if (status === 429) throw problem(status, 'Слишком много попыток. Попробуйте через минуту.')
      if (status === 401) throw problem(status, 'Неверный пароль.')
      return json(response, { ok: true })
    }
    if (path === '/api/admin/logout' && method === 'POST') {
      auth.signOut(request, response)
      return json(response, { ok: true })
    }
    if (!auth.authorized(request)) throw problem(401, 'Требуется вход в админку.')
    if (path === '/api/admin/archive' && method === 'POST') {
      if (!request.headers.origin) throw problem(403, 'Загрузка доступна из админки сайта.')
      return json(response, await archive.upload(request, url.searchParams.get('filename')), 201)
    }
    if (path === '/api/admin/archive' && method === 'DELETE') {
      return json(response, await archive.remove((await input(request)).url))
    }
    if (path === '/api/admin/state' && method === 'GET') {
      const messages = db.prepare('SELECT id, name, message, created, approved FROM chat ORDER BY approved ASC, id DESC LIMIT 200').all()
      const music = db.prepare('SELECT created, song, synced FROM music ORDER BY created DESC LIMIT 200').all()
      return json(response, { settings, messages, music, sheetsConnected: Boolean(process.env.SHEETS_WEBHOOK_URL) })
    }
    if (path === '/api/admin/settings' && method === 'PUT') {
      return json(response, saveSettings(db, await input(request)))
    }
    const adminChat = path.match(/^\/api\/admin\/chat\/(\d+)$/)
    if (adminChat && ['PATCH', 'DELETE'].includes(method)) {
      const id = Number(adminChat[1])
      const query = method === 'PATCH' ? 'UPDATE chat SET approved = 1 WHERE id = ?' : 'DELETE FROM chat WHERE id = ?'
      db.prepare(query).run(id)
      return json(response, { ok: true })
    }
    throw problem(404, 'Страница не найдена.')
  }
}
