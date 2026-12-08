import { linkLabels, sections } from './settings.js'
import { quizFields } from './quiz.js'

const get = id => document.getElementById(id)
const form = get('admin-form')
const status = get('admin-status')
const archive = get('admin-archive')
let settings

function node(tag, text, className) {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (className) element.className = className
  return element
}

function notice(message, error = false) {
  status.textContent = message
  status.hidden = !message
  status.toggleAttribute('data-error', error)
}

async function api(path, method = 'GET', data) {
  const file = data instanceof File
  const response = await fetch('/api/admin/' + path, {
    method,
    ...(data && {
      body: file ? data : JSON.stringify(data),
      headers: { 'Content-Type': file ? data.type : 'application/json' }
    })
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

function labelField(label, options = {}) {
  const { value = '', name, type = 'text', placeholder = '', required = false } = options
  const input = node(type === 'textarea' ? 'textarea' : 'input')
  if (type !== 'textarea') input.type = type
  input.name = name || ''
  input.value = value
  input.placeholder = placeholder
  input.required = required
  const wrapper = node('label')
  if (type === 'checkbox') {
    input.checked = Boolean(value)
    wrapper.className = 'check'
    wrapper.append(input, label)
  } else wrapper.append(label, input)
  return wrapper
}

function upload(target, accept, label) {
  const picker = node('input', '', 'admin-file')
  picker.type = 'file'
  picker.accept = accept
  picker.setAttribute('aria-label', label)
  picker.addEventListener('change', async () => {
    const file = picker.files[0]
    if (!file) return
    picker.disabled = true
    try {
      const result = await api('upload', 'POST', file)
      target.value = result.url
      notice('Файл загружен. Сохрани настройки, чтобы применить его.')
    } catch (error) {
      notice(error.message, true)
    } finally {
      picker.disabled = false
    }
  })
  return picker
}

function control(label, action) {
  const button = node('button', label, 'button button-white')
  button.type = 'button'
  button.addEventListener('click', action)
  return button
}

function recordFields(record = { title: '', url: '', visible: true }) {
  if (archive.children.length >= 40) return notice('Можно добавить до 40 записей.', true)
  const row = node('div', '', 'record-settings')
  const source = labelField('Ссылка на запись', { value: record.url, name: 'record-url', required: true })
  row.append(labelField('Название записи', { value: record.title, name: 'record-title', required: true }), source,
    upload(source.querySelector('input'), 'audio/mpeg,audio/mp4,audio/wav,audio/ogg', 'Загрузить аудиозапись'),
    labelField('Показывать запись', { value: record.visible, name: 'record-visible', type: 'checkbox' }))
  const actions = node('div', '', 'admin-actions')
  actions.append(
    control('Выше', () => row.previousElementSibling?.before(row)),
    control('Ниже', () => row.nextElementSibling?.after(row)),
    control('Убрать', () => row.remove())
  )
  row.append(actions)
  archive.append(row)
}

function pageCopy(element) {
  const copy = element.cloneNode(true)
  copy.querySelectorAll('br').forEach(line => line.replaceWith(line.classList.contains('mobile-copy-break') ? '' : '\n'))
  return copy.textContent.trim()
}

function buildForm(page) {
  for (const key of ['phase', 'chatOpen', 'moderate', 'demoRadio']) {
    const field = form.elements[key]
    if (field.type === 'checkbox') field.checked = settings[key]
    else field.value = settings[key]
  }
  for (const [key, label] of Object.entries(sections)) {
    get('admin-sections').append(labelField(label, { name: 'section-' + key, type: 'checkbox', value: settings.sections[key] }))
  }
  for (const [key, label] of Object.entries(linkLabels)) {
    get('admin-links').append(labelField(label, { name: 'link-' + key, value: settings.links[key] }))
  }
  const copy = Object.fromEntries([...page.querySelectorAll('[data-edit], [data-placeholder]')].map(element =>
    [element.dataset.edit || element.dataset.placeholder, element.placeholder || pageCopy(element)]
  ))
  Object.assign(copy, {
    'chat-welcome': 'Вместе в Новый год!', 'chat-reply': 'Ответить', 'chat-remove': 'Удалить',
    'music-success': 'Спасибо! Твоя заявка отправлена. Музыкальные желания будем исполнять в прямом эфире 22 декабря.'
  })
  for (const [key, placeholder] of Object.entries(copy)) {
    get('admin-text').append(labelField(placeholder, {
      name: 'text-' + key, type: 'textarea', value: settings.text[key]
    }))
  }
  const images = new Map([...page.querySelectorAll('[data-image]')].map(element =>
    [element.dataset.image, element.getAttribute('src')]
  ))
  for (const [key, placeholder] of images) {
    const wrapper = node('div')
    const field = labelField(key, { name: 'image-' + key, placeholder, value: settings.images[key] })
    wrapper.append(field, upload(field.querySelector('input'), 'image/png,image/jpeg,image/webp,image/avif', 'Загрузить ' + key))
    get('admin-images').append(wrapper)
  }
  for (const [key, placeholder] of Object.entries(quizFields)) {
    get('admin-quiz').append(labelField(placeholder, {
      name: 'quiz-' + key, type: 'textarea', value: settings.quiz[key]
    }))
  }
  settings.archive.forEach(recordFields)
  form.hidden = false
}

const time = new Intl.DateTimeFormat('ru', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
function records(data) {
  const list = get('admin-chat')
  list.replaceChildren(...data.messages.map(message => {
    const li = node('li')
    li.append(node('strong', message.name), node('p', message.message),
      node('small', time.format(new Date(message.created)) + (message.approved ? '' : ' · на модерации')))
    const actions = node('div', '', 'admin-actions')
    const change = async method => {
      try {
        await api('chat/' + message.id, method)
        records(await api('state'))
      } catch (error) {
        notice(error.message, true)
      }
    }
    if (!message.approved) actions.append(control('Одобрить', () => change('PATCH')))
    actions.append(control('Удалить', () => change('DELETE')))
    li.append(actions)
    return li
  }))
  if (!list.children.length) list.append(node('li', 'Сообщений пока нет.'))
  get('sheets-status').textContent = data.sheetsConnected ? 'Синхронизация с Google Таблицей включена.' : 'Заявки сохраняются в локальной базе.'
  get('admin-music').replaceChildren(...data.music.map(entry => node('li',
    time.format(new Date(entry.created)) + ' · ' + entry.song + (data.sheetsConnected && !entry.synced ? ' · ожидает синхронизации' : ''))))
}

form.addEventListener('submit', async event => {
  event.preventDefault()
  const fields = new FormData(form)
  const checked = key => fields.has(key)
  const group = prefix => Object.fromEntries([...fields.entries()]
    .filter(([key, value]) => key.startsWith(prefix) && value.trim())
    .map(([key, value]) => [key.slice(prefix.length), value]))
  const submit = form.querySelector('[type="submit"]')
  submit.disabled = true
  try {
    settings = await api('settings', 'PUT', {
      phase: fields.get('phase'),
      chatOpen: checked('chatOpen'), moderate: checked('moderate'), demoRadio: checked('demoRadio'),
      sections: Object.fromEntries(Object.keys(sections).map(key => [key, checked('section-' + key)])),
      links: group('link-'), text: group('text-'), images: group('image-'), quiz: group('quiz-'),
      archive: [...archive.children].map(row => ({
        title: row.querySelector('[name="record-title"]').value,
        url: row.querySelector('[name="record-url"]').value,
        visible: row.querySelector('[name="record-visible"]').checked
      }))
    })
    notice('Настройки сохранены.')
  } catch (error) {
    notice(error.message, true)
  } finally {
    submit.disabled = false
  }
})
get('add-record').addEventListener('click', () => recordFields())
get('refresh-data').addEventListener('click', async () => {
  try { records(await api('state')) } catch (error) { notice(error.message, true) }
})

try {
  const [data, markup] = await Promise.all([api('state'), fetch('/').then(response => response.text())])
  settings = data.settings
  buildForm(new DOMParser().parseFromString(markup, 'text/html'))
  records(data)
} catch (error) {
  notice(error.message, true)
}
