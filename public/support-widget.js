import { SupportClient } from './support-client.js'

const ticketStates = { NEW: 'Ожидает ответа', IN_PROGRESS: 'В работе', CLOSED: 'Закрыто' }
const date = new Intl.DateTimeFormat('ru', { dateStyle: 'medium' })

function node(tag, value = '', className = '') {
  const element = document.createElement(tag)
  element.textContent = value
  if (className) element.className = className
  return element
}

export function attachSupport(dialog) {
  const get = id => dialog.querySelector('#support-' + id)
  const views = [...dialog.querySelectorAll('[data-support-view]')]
  const ticketList = get('tickets')
  const messages = get('messages')
  const newForm = get('new-form')
  const restoreForm = get('restore-form')
  const replyForm = get('reply-form')
  const status = get('status')
  const messageIds = new Set()
  let client
  let visitor
  let activeTicket
  let nextCursor
  let stopWatching
  let ticketDraft
  let messageDraft

  function notice(text = '', error = false) {
    status.textContent = text
    status.hidden = !text
    status.toggleAttribute('data-error', error)
  }

  function view(name) {
    for (const element of views) element.hidden = element.dataset.supportView !== name
  }

  function isCurrent(api) {
    return dialog.open && api === client
  }

  function showForm() {
    get('identity').hidden = Boolean(visitor)
    for (const name of ['name', 'email']) newForm.elements[name].disabled = Boolean(visitor)
    get('restore').hidden = Boolean(visitor)
    get('new-back').hidden = !visitor
    view('new')
    newForm.elements[visitor ? 'subject' : 'name'].focus()
  }

  function stopChat() {
    stopWatching?.()
    stopWatching = undefined
    activeTicket = undefined
  }

  function renderTicket(ticket) {
    const row = node('li')
    const button = node('button', '', 'support-ticket')
    button.type = 'button'
    button.append(node('strong', ticket.subject), node('span', ticketStates[ticket.status] ?? '', 'support-note'))
    button.addEventListener('click', () => showChat(client, ticket))
    row.append(button)
    return row
  }

  async function showHistory(api, before) {
    const result = await api.listTickets({ before, limit: 20 })
    if (!isCurrent(api)) return
    stopChat()
    if (!before) ticketList.replaceChildren()
    if (!before && !result.tickets.length) ticketList.append(node('li', 'Обращений пока нет.', 'support-note'))
    else ticketList.append(...result.tickets.map(renderTicket))
    nextCursor = result.hasMore ? result.nextCursor : undefined
    get('more').hidden = !nextCursor
    view('history')
    if (!before) (ticketList.querySelector('button') ?? get('new')).focus()
  }

  function appendMessages(entries) {
    const nearEnd = messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 24
    for (const entry of entries) {
      if (messageIds.has(entry.id)) continue
      messageIds.add(entry.id)
      const item = node('li', '', 'support-message')
      item.toggleAttribute('data-own', entry.authorType === 'visitor')
      item.append(node('strong', entry.authorName), node('p', entry.body))
      messages.append(item)
    }
    if (nearEnd) messages.scrollTop = messages.scrollHeight
  }

  function ticketStatus(ticket) {
    get('ticket-status').textContent = ticketStates[ticket.status] ?? ''
    replyForm.hidden = ticket.status === 'CLOSED'
  }

  function showChat(api, ticket, entries = []) {
    stopChat()
    notice()
    activeTicket = ticket.id
    replyForm.reset()
    get('code').hidden = true
    get('subject').textContent = ticket.subject
    ticketStatus(ticket)
    messageIds.clear()
    messages.replaceChildren()
    view('chat')
    get('subject').focus()
    appendMessages(entries)
    stopWatching = api.watchMessages(ticket.id, (batch, page) => {
      if (!isCurrent(api) || activeTicket !== ticket.id) return
      notice()
      appendMessages(batch)
      ticketStatus(page.ticket)
    }, {
      after: entries.at(-1)?.id ?? 0,
      onError: error => { if (isCurrent(api)) notice(error.message || 'Не удалось обновить переписку.', true) }
    })
  }

  async function showCode(api, ticketId) {
    const result = await api.exportRecoveryCode()
    if (!isCurrent(api) || activeTicket !== ticketId) return
    get('code-value').textContent = result.recoveryCode
    const expires = new Date(result.expiresAt)
    get('code-expires').textContent = Number.isFinite(expires.getTime())
      ? 'Действует до ' + date.format(expires) + '. Используйте код на этом сайте.'
      : 'Используйте код на этом сайте, чтобы открыть переписку.'
    get('code').hidden = false
  }

  async function act(control, action) {
    const api = client
    if (!api || control.disabled) return
    control.disabled = true
    notice()
    try { await action(api) }
    catch (error) {
      if (isCurrent(api)) notice(error.message || 'Не удалось связаться с поддержкой. Попробуйте ещё раз.', true)
    } finally { control.disabled = false }
  }

  function submit(form, action) {
    form.addEventListener('submit', event => {
      event.preventDefault()
      void act(form.querySelector('[type="submit"]'), api => action(api, Object.fromEntries(new FormData(form))))
    })
  }

  submit(newForm, async (api, { name, email, subject, message }) => {
    const body = message.trim()
    if (!body) throw new Error('Напишите сообщение.')
    if (!visitor) {
      const session = await api.createSession(name?.trim(), email?.trim())
      if (!isCurrent(api)) return
      visitor = session.visitor
    }
    if (ticketDraft?.body !== body || ticketDraft?.subject !== subject) {
      ticketDraft = { subject, body, clientRequestId: crypto.randomUUID() }
    }
    const { ticket, messages: entries } = await api.createTicket(ticketDraft)
    if (!isCurrent(api)) return
    ticketDraft = undefined
    newForm.reset()
    showChat(api, ticket, entries)
    await showCode(api, ticket.id)
  })

  submit(restoreForm, async (api, { recoveryCode }) => {
    const session = await api.recover(recoveryCode)
    if (!isCurrent(api)) return
    visitor = session.visitor
    restoreForm.reset()
    await showHistory(api)
  })

  submit(replyForm, async (api, { message }) => {
    const ticketId = activeTicket
    const body = message.trim()
    if (!body) throw new Error('Напишите сообщение.')
    if (messageDraft?.ticketId !== ticketId || messageDraft?.body !== body) {
      messageDraft = { ticketId, body, clientMessageId: crypto.randomUUID() }
    }
    const result = await api.sendMessage(ticketId, body, messageDraft.clientMessageId)
    if (!isCurrent(api) || ticketId !== activeTicket) return
    messageDraft = undefined
    replyForm.reset()
    appendMessages([result.message])
  })

  get('new').addEventListener('click', showForm)
  get('restore').addEventListener('click', () => {
    notice()
    view('restore')
    restoreForm.elements.recoveryCode.focus()
  })
  get('restore-back').addEventListener('click', () => { notice(); showForm() })
  get('more').addEventListener('click', event => { void act(event.currentTarget, api => showHistory(api, nextCursor)) })
  for (const id of ['new-back', 'chat-back']) {
    get(id).addEventListener('click', event => { void act(event.currentTarget, api => showHistory(api)) })
  }
  get('show-code').addEventListener('click', event => { void act(event.currentTarget, api => showCode(api, activeTicket)) })
  get('copy-code').addEventListener('click', event => {
    void act(event.currentTarget, async () => {
      await navigator.clipboard.writeText(get('code-value').textContent)
      notice('Код скопирован.')
    })
  })
  dialog.addEventListener('close', () => {
    stopChat()
    client?.dispose()
    client = undefined
    view()
    notice()
  })

  return {
    async open() {
      client?.dispose()
      const api = client = new SupportClient()
      visitor = undefined
      notice('Загружаем обращения…')
      try {
        const session = await api.getSession()
        if (!isCurrent(api)) return
        visitor = session.visitor
        await showHistory(api)
        if (isCurrent(api)) notice()
      } catch (error) {
        if (!isCurrent(api)) return
        notice(error.status === 401 ? '' : error.message, error.status !== 401)
        showForm()
      }
    }
  }
}
