/** Headless first-party HTTP client. No integration credentials or UI belong here. */
export class SupportError extends Error {
  constructor(message, status, details, code) {
    super(message);
    this.name = 'SupportError';
    this.status = status;
    this.details = details;
    this.code = code;
  }
}

export class SupportClient {
  constructor(options = {}) {
    const base = options.basePath ?? '/support-api';
    if (!base.startsWith('/') || base.startsWith('//') || /[?#\\]/.test(base)) {
      throw new TypeError('basePath must be a same-origin absolute path');
    }
    this.basePath = base.replace(/\/$/, '');
    this.fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.document = options.document ?? globalThis.document;
    this.storage = options.storage;
    this.storageKey = options.storageKey ?? 'support-websites:guest-recovery';
    this.activeInterval = Math.max(options.activeInterval ?? 5000, 1000);
    this.hiddenInterval = Math.max(options.hiddenInterval ?? 30000, this.activeInterval);
    this.pollers = new Set();
    this.controllers = new Set();
    this.disposed = false;
  }

  async request(path, { method = 'GET', body, signal } = {}) {
    if (this.disposed) throw new SupportError('Client has been disposed', 0);
    const controller = new AbortController();
    this.controllers.add(controller);
    const combined = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
    try {
      const response = await this.fetch(`${this.basePath}${path}`, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: combined,
      });
      const result = response.status === 204 ? {} : await response.json();
      if (!response.ok) throw new SupportError(result.error ?? `HTTP ${response.status}`, response.status, result.details, result.code);
      return result;
    } finally {
      this.controllers.delete(controller);
    }
  }

  createSession(name, email) {
    if (!String(name ?? '').trim()) return Promise.reject(new TypeError('Visitor name is required'));
    return this.request('/session', {
      method: 'POST',
      body: { name: String(name).trim(), ...(email === undefined ? {} : { email: String(email).trim() }) },
    });
  }

  getSession() { return this.request('/session'); }
  listTickets({ before, limit } = {}) {
    const params = new URLSearchParams();
    if (before !== undefined) params.set('before', String(this.id(before)));
    if (limit !== undefined) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('limit must be between 1 and 100');
      params.set('limit', String(limit));
    }
    return this.request(`/tickets${params.size ? `?${params}` : ''}`);
  }

  createTicket({ subject, body, clientRequestId = crypto.randomUUID() }) {
    return this.request('/tickets', { method: 'POST', body: { subject, body, clientRequestId } });
  }

  getMessages(ticketId, after = 0, options = {}) {
    return this.request(`/tickets/${this.id(ticketId)}/messages?after=${encodeURIComponent(after)}`, options);
  }

  sendMessage(ticketId, body, clientMessageId = crypto.randomUUID()) {
    return this.request(`/tickets/${this.id(ticketId)}/messages`, { method: 'POST', body: { body, clientMessageId } });
  }

  rate(ticketId, rating, comment = '') {
    return this.request(`/tickets/${this.id(ticketId)}/rating`, { method: 'POST', body: { rating, comment } });
  }

  id(value) {
    if (!/^[1-9]\d*$/.test(String(value))) throw new TypeError('A positive numeric ticket ID is required');
    return value;
  }

  /** Show the guest code and its expiry. Persist only by explicit opt-in. */
  async exportRecoveryCode({ persist = false } = {}) {
    const result = await this.request('/session/recovery-code', { method: 'POST', body: {} });
    if (persist && this.storage) {
      this.storage.setItem(this.storageKey, result.expiresAt ? JSON.stringify(result) : result.recoveryCode);
    }
    return result;
  }

  async recover(recoveryCode) {
    if (!String(recoveryCode ?? '').trim()) throw new TypeError('Recovery code is required');
    return this.request('/session/recover', {
      method: 'POST',
      body: { recoveryCode: String(recoveryCode).trim() },
    });
  }

  async recoverRemembered() {
    let code;
    try { code = this.storage?.getItem(this.storageKey); } catch { return null; }
    if (!code) return null;
    if (code.startsWith('{')) {
      try {
        const saved = JSON.parse(code);
        if (!(Date.parse(saved.expiresAt) > Date.now())) {
          this.storage.removeItem(this.storageKey);
          return null;
        }
        code = saved.recoveryCode;
      } catch { return null; }
    }
    try { return await this.recover(code); }
    catch (error) {
      if (error.code === 'SESSION_INVALID') {
        try { this.storage.removeItem(this.storageKey); } catch { /* storage can be blocked */ }
      }
      throw error;
    }
  }

  /** Fragment is never sent to the web server. Strip it before any network request. */
  async recoverFromFragment(location = globalThis.location, history = globalThis.history) {
    const values = new URLSearchParams(location.hash.replace(/^#/, ''));
    const code = values.get('support-recovery');
    if (!code) return null;
    values.delete('support-recovery');
    history.replaceState(history.state, '', `${location.pathname}${location.search}${values.size ? `#${values}` : ''}`);
    return this.recover(code);
  }

  /** Schedules the next request only after the previous one settles: no overlaps. */
  watchMessages(ticketId, onMessages, { after = 0, onError = () => {}, signal } = {}) {
    this.id(ticketId);
    if (this.disposed) throw new SupportError('Client has been disposed', 0);
    let cursor = after;
    let errors = 0;
    let timer;
    let stopped = false;
    let requestController;
    const interval = () => this.document?.visibilityState === 'hidden' ? this.hiddenInterval : this.activeInterval;
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      requestController?.abort();
      this.pollers.delete(stop);
      this.document?.removeEventListener?.('visibilitychange', visibility);
      signal?.removeEventListener('abort', stop);
    };
    const schedule = (delay) => { if (!stopped) timer = setTimeout(poll, delay); };
    const poll = async () => {
      if (stopped) return;
      requestController = new AbortController();
      let more = false;
      try {
        const result = await this.getMessages(ticketId, cursor, { signal: requestController.signal });
        if (stopped) return;
        const messages = result.messages ?? [];
        await onMessages(messages, result);
        if (messages.length) {
          cursor = result.nextCursor ?? messages.at(-1).id;
        }
        more = result.hasMore === true;
        errors = 0;
      } catch (error) {
        if (stopped || error.name === 'AbortError') return;
        errors += 1;
        onError(error);
        if ([401, 403, 404, 410].includes(error.status)) { stop(); return; }
      } finally {
        requestController = undefined;
      }
      schedule(more ? 0 : Math.min(interval() * 2 ** Math.min(errors, 4), 120000));
    };
    const visibility = () => {
      // Do not start a second request when a poll is still pending.
      if (!requestController && !stopped) { clearTimeout(timer); schedule(interval()); }
    };
    this.pollers.add(stop);
    this.document?.addEventListener?.('visibilitychange', visibility);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop(); else schedule(0);
    return stop;
  }

  stopPolling() { for (const stop of [...this.pollers]) stop(); }

  /** Clear this site's bridge cookie when its own account logs out; retain history. */
  async logout() {
    this.stopPolling();
    return this.request('/session/logout', { method: 'POST', body: {} });
  }

  /** Explicitly revokes guest access on the platform; ticket history remains. */
  async forget() {
    this.stopPolling();
    const result = await this.request('/session/forget', { method: 'POST', body: {} });
    try { this.storage?.removeItem(this.storageKey); } catch { /* optional storage */ }
    return result;
  }

  dispose() {
    this.stopPolling();
    for (const controller of this.controllers) controller.abort();
    this.disposed = true;
  }
}
