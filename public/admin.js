import { linkLabels } from './settings.js'
import { parseMetrikaSnippet } from './metrika-snippet.js'
import { archiveExtensions, archiveFileLimit, archiveLimit } from './archive-settings.js'

const get = id => document.getElementById(id)
const linksForm = get('links-form')
const chatForm = get('chat-form')
const metrikaForm = get('metrika-form')
const archiveForm = get('archive-form')
const logout = get('logout')
const time = new Intl.DateTimeFormat('ru', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
let currentSettings
let archiveBusy = false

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
  if (response.status === 401) window.location.reload()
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
  field.placeholder = key === 'facecast' ? 'Вставьте ссылку на эфир' : 'Вставьте ссылку'
  const wrapper = node('label', label)
  wrapper.append(field)
  return wrapper
}

function setupTabs() {
  const tabs = [...document.querySelectorAll('.admin-tabs [role="tab"]')]
  const panelId = tab => tab.getAttribute('aria-controls')
  const currentTab = () => tabs.find(tab => '#' + panelId(tab) === window.location.hash) ?? tabs[0]

  function show(tab) {
    for (const item of tabs) {
      const selected = item === tab
      item.setAttribute('aria-selected', String(selected))
      item.tabIndex = selected ? 0 : -1
      get(panelId(item)).hidden = !selected
    }
  }

  function select(tab) {
    const hash = '#' + panelId(tab)
    if (window.location.hash !== hash) history.replaceState(null, '', hash)
    show(tab)
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab))
    tab.addEventListener('keydown', event => {
      const last = tabs.length - 1
      const next = {
        ArrowLeft: index === 0 ? last : index - 1,
        ArrowRight: index === last ? 0 : index + 1,
        Home: 0,
        End: last
      }[event.key]
      if (typeof next !== 'number') return
      event.preventDefault()
      select(tabs[next])
      tabs[next].focus()
    })
  })
  window.addEventListener('hashchange', () => show(currentTab()))
  show(currentTab())
}

function setupPhase(initialPhase) {
  const panel = get('phase')
  const actions = get('phase-actions')
  const buttons = [...actions.querySelectorAll('button')]
  const status = get('phase-notice')
  const holdDuration = 1200
  let currentPhase
  let hold
  let saving = false
  actions.style.setProperty('--phase-hold-duration', holdDuration + 'ms')

  function show(phase) {
    currentPhase = phase === 'after' ? 'after' : 'main'
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.phase === currentPhase))
    const active = buttons.find(button => button.dataset.phase === currentPhase)
    get('phase-status').textContent = 'Сейчас на сайте · ' + active.textContent
  }

  function cancel() {
    if (!hold) return
    clearTimeout(hold.timer)
    delete hold.button.dataset.holding
    hold = undefined
  }

  function start(button, input) {
    if (hold || saving || button.dataset.phase === currentPhase) return
    notice(status)
    button.dataset.holding = ''
    const timer = setTimeout(async () => {
      cancel()
      if (panel.hidden) return
      saving = true
      buttons.forEach(item => item.setAttribute('aria-disabled', 'true'))
      try {
        const settings = await api('settings', 'PUT', { phase: button.dataset.phase })
        show(settings.phase)
        notice(status, 'Режим применён.')
      } catch (error) {
        notice(status, error.message, true)
      } finally {
        saving = false
        buttons.forEach(item => item.removeAttribute('aria-disabled'))
      }
    }, holdDuration)
    hold = { button, input, timer }
  }

  function cancelInput(input) {
    if (hold?.input === input) cancel()
  }

  for (const button of buttons) {
    button.addEventListener('pointerdown', event => {
      if (event.isPrimary && event.button === 0) start(button, event.pointerId)
    })
    button.addEventListener('pointerleave', event => cancelInput(event.pointerId))
    button.addEventListener('lostpointercapture', event => cancelInput(event.pointerId))
    button.addEventListener('pointermove', event => {
      if (hold?.input !== event.pointerId) return
      const { left, right, top, bottom } = button.getBoundingClientRect()
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) cancel()
    })
    button.addEventListener('contextmenu', event => event.preventDefault())
    button.addEventListener('keydown', event => {
      if (event.key !== ' ' && event.key !== 'Enter') return
      event.preventDefault()
      if (!event.repeat) start(button, event.key)
    })
    button.addEventListener('blur', () => { if (hold?.button === button) cancel() })
  }
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, event => cancelInput(event.pointerId))
  }
  window.addEventListener('keyup', event => cancelInput(event.key))
  window.addEventListener('keydown', event => { if (event.key === 'Escape') cancel() })
  window.addEventListener('blur', cancel)
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel() })
  show(initialPhase)
}

function applyLinks(settings) {
  for (const key of Object.keys(linkLabels)) linksForm.elements[key].value = settings.links[key] ?? ''
}

function applyChatSettings(settings) {
  chatForm.elements.chatOpen.checked = settings.chatOpen
  chatForm.elements.moderate.checked = settings.moderate
}

function applyMetrikaSettings({ metrika }) {
  const { counterId, enabled, webvisor } = metrikaForm.elements
  counterId.value = metrika.id
  counterId.required = metrika.enabled
  enabled.checked = metrika.enabled
  webvisor.checked = metrika.webvisor
  const dashboard = get('metrika-dashboard')
  if (metrika.id) dashboard.href = 'https://metrika.yandex.ru/dashboard?id=' + metrika.id
  else dashboard.removeAttribute('href')
  dashboard.hidden = !metrika.id
  notice(get('metrika-import-status'))
}

metrikaForm.elements.snippet.addEventListener('change', async event => {
  const input = event.currentTarget
  const file = input.files[0]
  if (!file) return
  const status = get('metrika-import-status')
  try {
    if (!/\.txt$/i.test(file.name)) throw new Error('Выберите текстовый файл с расширением .txt.')
    if (file.size > 64 * 1024) throw new Error('Размер TXT-файла должен быть не больше 64 КБ.')
    const text = await file.text()
    if (input.files[0] !== file || input.disabled) return
    const { id, webvisor } = parseMetrikaSnippet(text)
    metrikaForm.elements.counterId.value = id
    if (webvisor !== undefined) metrikaForm.elements.webvisor.checked = webvisor
    const option = webvisor === undefined ? 'Вебвизор в файле не указан.' : webvisor ? 'Вебвизор включён.' : 'Вебвизор выключен.'
    notice(status, `Найден счётчик №${id}. ${option} Нажмите «Сохранить», чтобы применить настройки.`)
  } catch (error) {
    if (input.files[0] === file) notice(status, error.message, true)
  } finally {
    if (input.files[0] === file) input.value = ''
  }
})

function settingsForm(form, read, display, success) {
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const controls = [...form.elements]
    const status = form.querySelector('[data-save-status]') ?? form.querySelector('.admin-notice')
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

function renderArchive(records) {
  currentSettings.archive = records
  get('archive-count').textContent = `${records.length} из ${archiveLimit}`
  const rows = records.map(record => {
    const item = node('li')
    const title = node('strong', record.title)
    if (!record.visible) title.append(node('small', ' · Скрыта', 'admin-muted'))
    const remove = control('Удалить', 'admin-button admin-button-danger')
    remove.setAttribute('aria-label', 'Удалить запись «' + record.title + '»')
    remove.addEventListener('click', () => {
      if (archiveBusy || !window.confirm('Удалить запись «' + record.title + '» из архива?')) return
      void changeArchive(async () => {
        renderArchive(await api('archive', 'DELETE', { url: record.url }))
        notice(get('archive-status'), 'Запись удалена.')
      })
    })
    item.append(title, remove)
    return item
  })
  get('admin-archive').replaceChildren(...(rows.length ? rows : [node('li', 'Записей пока нет.', 'admin-muted')]))
}

async function changeArchive(change) {
  archiveBusy = true
  archiveForm.querySelector('button').disabled = true
  archiveForm.elements.files.disabled = true
  get('admin-archive').inert = true
  try {
    await change()
  } catch (error) {
    notice(get('archive-status'), error.message, true)
  } finally {
    archiveBusy = false
    archiveForm.querySelector('button').disabled = false
    archiveForm.elements.files.disabled = false
    get('admin-archive').inert = false
  }
}

archiveForm.addEventListener('submit', event => {
  event.preventDefault()
  if (archiveBusy) return
  const files = [...archiveForm.elements.files.files]
  const status = get('archive-status')
  if (!files.length) return
  if (currentSettings.archive.length + files.length > archiveLimit) {
    return notice(status, `В архиве можно хранить до ${archiveLimit} записей. Выберите меньше файлов или освободите место.`, true)
  }
  const invalid = files.find(file => !file.size || file.size > archiveFileLimit ||
    !archiveExtensions.includes(file.name.split('.').pop().toLowerCase()))
  if (invalid) return notice(status, `«${invalid.name}» не подходит. Выберите непустой аудиофайл до 35 МБ.`, true)

  void changeArchive(async () => {
    archiveForm.reset()
    const failures = []
    let uploaded = 0
    for (const [index, file] of files.entries()) {
      notice(status, `Загрузка ${index + 1} из ${files.length} · ${file.name}`)
      try {
        const query = new URLSearchParams({ filename: file.name })
        const response = await fetch('/api/admin/archive?' + query, {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file
        })
        if (response.status === 401) {
          failures.push('Сессия истекла. Войдите в админку снова.')
          break
        }
        const result = await response.json().catch(() => null)
        if (!response.ok) throw new Error(result?.error || (response.status === 413
          ? 'Сервер отклонил размер файла.' : 'Сервер не принял файл.'))
        if (!Array.isArray(result)) throw new Error('Не удалось подтвердить загрузку. Обновите список записей.')
        renderArchive(result)
        uploaded++
      } catch (error) {
        failures.push(`«${file.name}» · ${error.message}`)
      }
    }
    notice(status, [`Загружено ${uploaded} из ${files.length}.`, ...failures].join(' '), failures.length > 0)
  })
})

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
    window.location.reload()
  } catch (error) {
    notice(get('admin-status'), error.message, true)
    logout.disabled = false
  }
})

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
metrikaForm.elements.enabled.addEventListener('change', event => {
  metrikaForm.elements.counterId.required = event.currentTarget.checked
})
settingsForm(metrikaForm, () => ({
  metrika: {
    id: metrikaForm.elements.counterId.value.trim(),
    enabled: metrikaForm.elements.enabled.checked,
    webvisor: metrikaForm.elements.webvisor.checked
  }
}), applyMetrikaSettings, 'Настройки Яндекс.Метрики сохранены.')

try {
  const data = await api('state')
  currentSettings = data.settings
  get('admin-links').append(...Object.entries(linkLabels).map(([key, label]) => linkField(key, label)))
  setupTabs()
  setupPhase(currentSettings.phase)
  applyLinks(currentSettings)
  applyChatSettings(currentSettings)
  applyMetrikaSettings(currentSettings)
  renderArchive(currentSettings.archive)
  renderChat(data)
  renderMusic(data)
  notice(get('admin-status'))
  get('admin-content').hidden = false
} catch (error) {
  notice(get('admin-status'), error.message, true)
}
