import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const cookieName = 'vi_admin'
const sessionSeconds = 12 * 60 * 60
const retryWindow = 60_000
const maxAttempts = 12
const digest = value => createHash('sha256').update(value).digest()

export function createAdminAuth({ password, localAccess, production }) {
  const expected = password ? digest(password) : null
  const sessions = new Map()
  const attempts = new Map()
  const token = request => request.headers.cookie?.match(/(?:^|;\s*)vi_admin=([\w-]{43})(?:;|$)/)?.[1]

  setInterval(() => {
    const now = Date.now()
    for (const [key, expires] of sessions) if (expires <= now) sessions.delete(key)
    for (const [key, attempt] of attempts) if (attempt.until <= now) attempts.delete(key)
  }, retryWindow).unref()

  function setCookie(request, response, value, maxAge) {
    const secure = production || request.socket.encrypted || request.headers['x-forwarded-proto'] === 'https'
    response.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`)
  }

  return {
    signInRequired: !localAccess,
    authorized(request) {
      return localAccess || (sessions.get(token(request)) ?? 0) > Date.now()
    },
    signIn(request, response, { username, password }) {
      const peer = request.socket.remoteAddress
      const now = Date.now()
      let attempt = attempts.get(peer)
      if (!attempt || attempt.until <= now) {
        attempt = { count: 0, until: now + retryWindow }
        attempts.set(peer, attempt)
      }
      if (attempt.count >= maxAttempts) {
        response.setHeader('Retry-After', String(Math.ceil((attempt.until - now) / 1000)))
        return 429
      }
      if (!expected || username !== 'admin' || typeof password !== 'string' || !timingSafeEqual(expected, digest(password))) {
        attempt.count += 1
        return 401
      }
      attempts.delete(peer)
      sessions.delete(token(request))
      const value = randomBytes(32).toString('base64url')
      sessions.set(value, now + sessionSeconds * 1000)
      setCookie(request, response, value, sessionSeconds)
      return 200
    },
    signOut(request, response) {
      sessions.delete(token(request))
      setCookie(request, response, '', 0)
    }
  }
}
