import { defaults, linkLabels } from './settings.js'

const get = id => document.getElementById(id)
const phaseForm = get('phase-form')
const linksForm = get('links-form')
const chatForm = get('chat-form')
const logout = get('logout')
const time = new Intl.DateTimeFormat('ru', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
let currentSettings

function node(tag, value = '', className = '') {
  const element = document.createElement(tag)
  element.textContent = value
  if (className) element.className = className
  return element
}

function notice(element, message = '', error = false) {
  element.textContent = message
  element.toggleAttribute('data-error', error)
}

async function api(path, method = 'GET', data) {
  const response = await fetch('/api/admin/' + path, {
    method,
    ...(data && { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } })
  })
  if (response.status === 401) window.location.replace('/admin')
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Повторите попытку.')
  return result
}

function linkField(key, label) {
  const field = node('input')
  field.name = key
  field.inputMode = 'url'
  field.autocomplete = 'off'
  field.spellcheck = false
  field.maxLength = 2048
  if (['advent', 'telemost'].includes(key)) field.placeholder = defaults.links[key]
  const wrapper = node('label', label)
  wrapper.append(field)
  return wrapper
}

function applyPhase(settings) {
  const select = phaseForm.elements.phase
  select.value = settings.phase === 'after' ? 'after' : 'main'
  get('phase-status').textContent = 'Сейчас на сайте · ' + select.selectedOptions[0].text
}

function applyLinks(settings) {
  for (const key of Object.keys(linkLabels)) linksForm.elements[key].value = settings.links[key] ?? ''
}

function applyChatSettings(settings) {
  chatForm.elements.chatOpen.checked = settings.chatOpen
  chatForm.elements.moderate.checked = settings.moderate
}

function settingsForm(form, read, display, success) {
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const controls = [...form.elements]
    const status = form.querySelector('.admin-notice')
    const changes = read()
    notice(status)
    controls.forEach(control => { control.disabled = true })
    try {
      display(await api('settings', 'PUT', changes))
      notice(status, success)
    } catch (error) {
      notice(status, error.message, true)
    } finally {
      controls.forEach(control => { control.disabled = false })
    }
  })
}

function control(label, className = 'admin-button') {
  const button = node('button', label, className)
  button.type = 'button'
  return button
}

function renderChat({ messages }) {
  const list = get('admin-chat')
  const items = messages.map(message => {
    const item = node('li')
    const entry = node('div', '', 'admin-chat-entry')
    const details = node('div', '', 'admin-message-heading')
    details.append(node('strong', message.name), node('small', time.format(new Date(message.created))))
    if (!message.approved) details.append(node('span', 'На модерации', 'admin-pending'))
    entry.append(details, node('p', message.message))

    const actions = node('div', '', 'admin-actions')
    const approve = control('Одобрить')
    const remove = control('Удалить', 'admin-button admin-button-danger')
    if (!message.approved) {
      approve.addEventListener('click', () => changeChat(message.id, 'PATCH'))
      actions.append(approve)
    }
    remove.addEventListener('click', () => changeChat(message.id, 'DELETE'))
    actions.append(remove)
    item.append(entry, actions)
    return item
  })
  list.replaceChildren(...(items.length ? items : [node('li', 'Сообщений пока нет.', 'admin-muted')]))
}

function renderMusic({ music, sheetsConnected }) {
  get('sheets-status').textContent = sheetsConnected
    ? 'Синхронизация с Google Таблицей включена.'
    : 'Заявки сохраняются в локальной базе.'
  get('sync-column').hidden = !sheetsConnected
  const rows = music.map(entry => {
    const row = node('tr')
    row.append(node('td', time.format(new Date(entry.created))), node('td', entry.song))
    if (sheetsConnected) row.append(node('td', entry.synced ? 'Отправлено' : 'Ожидает отправки'))
    return row
  })
  if (!rows.length) {
    const row = node('tr', '', 'admin-muted')
    const cell = node('td', 'Заявок пока нет.')
    cell.colSpan = sheetsConnected ? 3 : 2
    row.append(cell)
    rows.push(row)
  }
  get('admin-music').replaceChildren(...rows)
}

async function refresh(controls, status, render, change) {
  controls.forEach(button => { button.disabled = true })
  notice(status)
  try {
    if (change) await change()
    render(await api('state'))
  } catch (error) {
    notice(status, error.message, true)
  } finally {
    controls.forEach(button => { button.disabled = false })
  }
}

function changeChat(id, method) {
  const buttons = [get('refresh-chat'), ...get('admin-chat').querySelectorAll('button')]
  return refresh(buttons, get('chat-status'), renderChat, id && (() => api('chat/' + id, method)))
}

get('refresh-chat').addEventListener('click', () => changeChat())
get('refresh-music').addEventListener('click', event => refresh([event.currentTarget], get('music-status'), renderMusic))
logout.addEventListener('click', async () => {
  logout.disabled = true
  try {
    await api('logout', 'POST')
    window.location.replace('/admin')
  } catch (error) {
    notice(get('admin-status'), error.message, true)
    logout.disabled = false
  }
})

settingsForm(phaseForm, () => ({ phase: phaseForm.elements.phase.value }), applyPhase, 'Режим применён.')
settingsForm(linksForm, () => ({
  links: Object.fromEntries([...new FormData(linksForm)].filter(([key, value]) => value.trim() !== currentSettings.links[key]))
}), settings => {
  currentSettings.links = settings.links
  applyLinks(settings)
}, 'Ссылки сохранены.')
settingsForm(chatForm, () => ({
  chatOpen: chatForm.elements.chatOpen.checked,
  moderate: chatForm.elements.moderate.checked
}), applyChatSettings, 'Настройки чата сохранены.')

try {
  const data = await api('state')
  currentSettings = data.settings
  get('admin-links').append(...Object.entries(linkLabels).map(([key, label]) => linkField(key, label)))
  applyPhase(currentSettings)
  applyLinks(currentSettings)
  applyChatSettings(currentSettings)
  renderChat(data)
  renderMusic(data)
  logout.hidden = !data.signInRequired
  notice(get('admin-status'))
  get('admin-content').hidden = false
} catch (error) {
  notice(get('admin-status'), error.message, true)
}
