import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { createHash, createHmac } from 'node:crypto';

export const CAPABILITIES = ['identity', 'tickets', 'messages', 'polling', 'guest-recovery'];
const YEAR = 365 * 24 * 60 * 60;

function originOf(value, label) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error(`${label} must be an http(s) origin without path or credentials`);
  }
  return url.origin;
}

/**
 * Integrate these routes into the site's EXISTING backend, behind its real auth.
 * resolveAccount must read a validated server session; it must never trust request.body.userId.
 * Default is deliberately guest-only. No cross-origin browser CORS is enabled.
 */
export async function buildSiteAdapter(options) {
  const siteOrigin = originOf(options.siteOrigin, 'siteOrigin');
  const supportUrl = new URL(options.supportUrl);
  if (!['https:', 'http:'].includes(supportUrl.protocol) || supportUrl.username || supportUrl.password || supportUrl.search || supportUrl.hash) {
    throw new Error('supportUrl must be an http(s) base URL without credentials, query, or fragment');
  }
  const supportBase = `${supportUrl.origin}${supportUrl.pathname.replace(/\/+$/, '')}`;
  const apiKey = String(options.apiKey ?? '');
  if (apiKey.length < 20) throw new Error('A server-side integration API key is required');
  const send = options.upstreamFetch ?? globalThis.fetch;
  const resolveAccount = options.resolveAccount ?? (async () => null);
  const secure = siteOrigin.startsWith('https:');
  const cookieName = secure ? '__Host-support-session' : 'support_session';
  const knownSessions = new Set();
  const app = Fastify({ logger: false, bodyLimit: 32768, trustProxy: false });
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: '1 minute',
    // Behind the site's proxy, visitors may share one peer IP. Scope active
    // sessions independently without trusting X-Forwarded-For from a browser.
    keyGenerator: (request) => {
      const token = request.cookies?.[cookieName];
      const digest = token ? createHash('sha256').update(token).digest('hex') : null;
      // Never let arbitrary, unauthenticated cookie values create unlimited buckets.
      return digest && knownSessions.has(digest) ? `session:${digest}` : `ip:${request.ip}`;
    },
  });

  async function upstream(path, { method = 'GET', body, token } = {}) {
    let response;
    try {
      response = await send(`${supportBase}/api/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'X-Support-Origin': siteOrigin,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { 'X-Support-Session': token } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
    } catch {
      const error = new Error('Платформа поддержки временно недоступна');
      error.statusCode = 502;
      throw error;
    }
    // Bound upstream payloads as well as incoming browser requests.
    let size = 0;
    const chunks = [];
    if (response.body) {
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > 1024 * 1024) {
          const error = new Error('Слишком большой ответ платформы');
          error.statusCode = 502;
          throw error;
        }
        chunks.push(Buffer.from(chunk));
      }
    }
    let result;
    try { result = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; }
    catch {
      const error = new Error('Некорректный ответ платформы');
      error.statusCode = 502;
      throw error;
    }
    if (!response.ok) {
      const error = new Error(typeof result.error === 'string' ? result.error : `Ошибка платформы (${response.status})`);
      error.platformCode = typeof result.code === 'string' ? result.code : undefined;
      // Integration credentials belong to the website, not to the visitor.
      // Replacing them must never clear a visitor's otherwise valid cookie.
      error.statusCode = error.platformCode === 'INTEGRATION_UNAUTHORIZED' || response.status >= 500 ? 502 : response.status;
      throw error;
    }
    return result;
  }

  const setSession = (reply, token) => {
    const digest = createHash('sha256').update(token).digest('hex');
    knownSessions.delete(digest);
    knownSessions.add(digest);
    if (knownSessions.size > 10000) knownSessions.delete(knownSessions.values().next().value);
    reply.setCookie(cookieName, token, { path: '/', httpOnly: true, secure, sameSite: 'lax', maxAge: YEAR });
  };
  const clearSession = (reply) => reply.clearCookie(cookieName, { path: '/', httpOnly: true, secure, sameSite: 'lax' });
  const fail = (status, message) => { const error = new Error(message); error.statusCode = status; throw error; };

  async function accountOf(request) {
    const account = await resolveAccount(request);
    if (account === null || account === undefined) return null;
    if (!String(account.id ?? '').trim() || !String(account.name ?? '').trim()) {
      fail(500, 'Сайт передал неполную подтверждённую учётную запись');
    }
    const email = typeof account.email === 'string' ? account.email.trim() : '';
    return { externalUserId: String(account.id), name: String(account.name).trim(), ...(email ? { email } : {}) };
  }

  function browserSession(session) {
    const { email, ...visitor } = session.visitor;
    return { visitor };
  }

  async function resume(token) {
    if (!token) return null;
    try { return await upstream('/sessions/resume', { method: 'POST', body: { token } }); }
    catch (error) {
      if (error.platformCode === 'SESSION_INVALID' && [401, 410].includes(error.statusCode)) return null;
      throw error;
    }
  }

  async function currentSession(request, reply, resolvedAccount) {
    const account = resolvedAccount ?? await accountOf(request);
    const token = request.cookies[cookieName];
    const existing = await resume(token);
    if (account) {
      if (existing?.visitor.kind === 'account' && existing.visitor.externalUserId === account.externalUserId) {
        if (existing.visitor.name !== account.name || (account.email && existing.visitor.email !== account.email)) {
          const updated = await upstream('/sessions', { method: 'POST', body: { kind: 'account', ...account }, token: existing.visitorToken });
          setSession(reply, updated.visitorToken);
          return updated;
        }
        setSession(reply, existing.visitorToken);
        return existing;
      }
      // Switching accounts never inherits the previous account's or guest's conversations.
      const session = await upstream('/sessions', { method: 'POST', body: { kind: 'account', ...account } });
      setSession(reply, session.visitorToken);
      return session;
    }
    if (existing?.visitor.kind === 'guest') {
      setSession(reply, existing.visitorToken);
      return existing;
    }
    clearSession(reply);
    fail(401, 'Начните гостевой чат или восстановите его по коду');
  }

  const idOf = (request) => {
    const id = String(request.params.id);
    if (!/^[1-9]\d*$/.test(id)) fail(400, 'Некорректный номер заявки');
    return id;
  };

  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    if (request.url.startsWith('/support-api') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      if (request.headers.origin !== siteOrigin) return reply.code(403).send({ error: 'Origin сайта не совпадает' });
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
        return reply.code(415).send({ error: 'Требуется Content-Type: application/json' });
      }
    }
  });

  app.get('/.well-known/support-bridge.json', async (request, reply) => {
    const challenge = String(request.query.challenge ?? '');
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(challenge)) return reply.code(400).send({ error: 'Некорректный challenge' });
    const tokenHash = createHash('sha256').update(apiKey).digest('hex');
    const proof = createHmac('sha256', tokenHash).update(`${challenge}\n${siteOrigin}`).digest('hex');
    return { protocol: 'support-websites', version: '1.0', origin: siteOrigin, challenge, capabilities: CAPABILITIES, proof };
  });

  app.post('/support-api/session', async (request, reply) => {
    const account = await accountOf(request);
    if (account) return browserSession(await currentSession(request, reply, account));
    const name = String(request.body?.name ?? '').trim();
    if (!name || name.length > 120) return reply.code(400).send({ error: 'Укажите имя длиной до 120 символов' });
    const existing = await resume(request.cookies[cookieName]);
    const token = existing?.visitor.kind === 'guest' ? existing.visitorToken : undefined;
    const email = typeof request.body?.email === 'string' ? request.body.email.trim() : '';
    if ((email || !token) && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      return reply.code(400).send({ error: 'Укажите корректный email' });
    }
    const session = await upstream('/sessions', {
      method: 'POST',
      body: { kind: 'guest', name, ...(email ? { email } : {}) },
      token,
    });
    setSession(reply, session.visitorToken);
    return browserSession(session);
  });

  app.get('/support-api/session', async (request, reply) => {
    const session = await currentSession(request, reply);
    return browserSession(session);
  });

  app.post('/support-api/session/recover', {
    config: { rateLimit: { max: 12, timeWindow: '1 minute', keyGenerator: request => request.ip } },
  }, async (request, reply) => {
    if (await accountOf(request)) fail(409, 'Выйдите из учётной записи для восстановления гостевого чата');
    const recoveryCode = String(request.body?.recoveryCode ?? '').trim().toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{4}$/.test(recoveryCode)) {
      fail(400, 'Введите код из четырёх символов');
    }
    const session = await upstream('/sessions/recover', { method: 'POST', body: { recoveryCode } });
    setSession(reply, session.visitorToken);
    return browserSession(session);
  });

  app.post('/support-api/session/recovery-code', async (request, reply) => {
    const session = await currentSession(request, reply);
    if (session.visitor.kind !== 'guest') fail(409, 'Учётная запись восстанавливает чат после входа на сайт');
    return upstream('/sessions/recovery-code', { method: 'POST', body: {}, token: session.visitorToken });
  });

  app.post('/support-api/session/forget', async (request, reply) => {
    const session = await currentSession(request, reply);
    if (session.visitor.kind !== 'guest') fail(409, 'Для учётной записи используйте выход на сайте');
    await upstream('/sessions/revoke', { method: 'POST', body: {}, token: session.visitorToken });
    clearSession(reply);
    return { ok: true };
  });

  app.post('/support-api/session/logout', async (_request, reply) => {
    clearSession(reply);
    return { ok: true };
  });

  app.get('/support-api/tickets', async (request, reply) => {
    const session = await currentSession(request, reply);
    const params = new URLSearchParams();
    if (request.query.before !== undefined) {
      const before = String(request.query.before);
      if (!/^[1-9]\d*$/.test(before)) fail(400, 'Некорректный курсор');
      params.set('before', before);
    }
    if (request.query.limit !== undefined) {
      const limit = Number(request.query.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail(400, 'limit должен быть от 1 до 100');
      params.set('limit', String(limit));
    }
    return upstream(`/tickets${params.size ? `?${params}` : ''}`, { token: session.visitorToken });
  });

  app.post('/support-api/tickets', async (request, reply) => {
    const session = await currentSession(request, reply);
    // Explicit allow-list: browser cannot inject user IDs, domain, status, or authorship.
    const { subject, body, clientRequestId } = request.body ?? {};
    const result = await upstream('/tickets', { method: 'POST', body: { subject, body, clientRequestId }, token: session.visitorToken });
    return reply.code(201).send(result);
  });

  app.get('/support-api/tickets/:id/messages', async (request, reply) => {
    const session = await currentSession(request, reply);
    const after = String(request.query.after ?? '0');
    if (!/^\d+$/.test(after)) fail(400, 'Некорректный курсор');
    return upstream(`/tickets/${idOf(request)}/messages?after=${encodeURIComponent(after)}`, { token: session.visitorToken });
  });

  app.post('/support-api/tickets/:id/messages', async (request, reply) => {
    const session = await currentSession(request, reply);
    const { body, clientMessageId } = request.body ?? {};
    const result = await upstream(`/tickets/${idOf(request)}/messages`, { method: 'POST', body: { body, clientMessageId }, token: session.visitorToken });
    return reply.code(201).send(result);
  });

  app.post('/support-api/tickets/:id/rating', async (request, reply) => {
    const session = await currentSession(request, reply);
    const { rating, comment } = request.body ?? {};
    return upstream(`/tickets/${idOf(request)}/rating`, { method: 'POST', body: { rating, comment }, token: session.visitorToken });
  });

  app.setErrorHandler((error, _request, reply) => {
    const status = Number(error.statusCode ?? 500);
    reply.code(status >= 400 && status < 600 ? status : 500).send({
      error: status >= 500 ? 'Не удалось связаться с поддержкой' : error.message,
      ...(error.platformCode ? { code: error.platformCode } : {}),
    });
  });

  app.decorate('registerDomain', () => upstream('/register', { method: 'POST', body: { origin: siteOrigin, name: options.siteName ?? new URL(siteOrigin).hostname } }));
  return app;
}
