import { playHeroIntro } from './hero-intro.js'
import { connectQuiz } from './quiz.js'
import { setupSectionEffects } from './section-effects.js'
import { defaults } from './settings.js'

const get = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const create = (tag, className, text) => {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text) element.textContent = text
  return element
}
const feedback = (element, message = '', error = false) => {
  element.textContent = message
  element.hidden = !message
  element.toggleAttribute('data-error', error)
}

export async function api(path, method = 'GET', data, signal) {
  const response = await fetch('/api/' + path, {
    method, signal,
    ...(data && { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } })
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Попробуй ещё раз.')
  return result
}

async function loadConfig() {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 1200)
  try { return await api('config', 'GET', undefined, controller.signal) }
  catch { return { ...defaults, links: { ...defaults.links, facecast: '' } } }
  finally { clearTimeout(timeout) }
}

const textLines = text => text.split('\n').flatMap((line, index) => index ? [document.createElement('br'), line] : [line])

function applySettings(config) {
  document.body.dataset.phase = config.phase
  all('[data-section], [data-main], [data-after]').forEach(element => {
    const { section } = element.dataset
    element.hidden = (section && config.sections[section] === false)
      || (element.hasAttribute('data-main') && config.phase === 'after')
      || (element.hasAttribute('data-after') && config.phase !== 'after')
  })
  all('[data-edit]').forEach(element => {
    const text = config.text[element.dataset.edit]
    if (!text) return
    const inlineLink = element.querySelector('.greet-telemost-link')
    const linkStart = inlineLink ? text.indexOf(inlineLink.textContent) : -1
    if (linkStart >= 0) {
      const linkEnd = linkStart + inlineLink.textContent.length
      element.replaceChildren(...textLines(text.slice(0, linkStart)), inlineLink, ...textLines(text.slice(linkEnd)))
    } else if (element.hasAttribute('data-link') || !text.includes('\n')) element.textContent = text
    else element.replaceChildren(...textLines(text))
    if (element.matches('.phone')) element.href = 'tel:' + text.replace(/[^\d+]/g, '')
  })
  document.querySelector('.header-phone-icon').href = document.querySelector('.header-phone').href
  all('[data-placeholder]').forEach(element => {
    const text = config.text[element.dataset.placeholder]
    if (text) {
      element.placeholder = text
      element.setAttribute('aria-label', text)
    }
  })
  if (config.phase === 'after') all('[data-replay-src]').forEach(element => {
    element.setAttribute(element.tagName === 'SOURCE' ? 'srcset' : 'src', element.dataset.replaySrc)
  })
  all('[data-image]').forEach(element => {
    const source = config.images[element.dataset.image]
    if (!source) return
    if (element.hasAttribute('data-src')) {
      element.dataset.src = source
    } else if (source !== element.getAttribute('src')) {
      element.removeAttribute('srcset')
      element.src = source
      element.parentElement.querySelectorAll('source').forEach(sourceElement => { sourceElement.srcset = source })
    }
  })
  all('[data-link]').forEach(element => {
    const link = config.links[element.dataset.link]
    if (link) {
      element.href = link
      element.target = '_blank'
      element.rel = 'noopener noreferrer'
    } else if (!element.hasAttribute('href')) {
      element.setAttribute('aria-disabled', 'true')
    }
  })
  document.querySelector('.hero-brand').classList.toggle('custom-copy',
    Boolean(config.text['radio-title'] || config.text['radio-slogan']))
  const reflection = document.querySelector('.studio-scene').cloneNode(true)
  document.querySelector('.reflection').append(reflection)
}

async function copyPhoneNumber(number) {
  try {
    await navigator.clipboard.writeText(number)
  } catch {
    const previousFocus = document.activeElement
    const field = create('textarea')
    field.value = number
    field.readOnly = true
    field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
    document.body.append(field)
    try {
      field.select()
      if (!document.execCommand('copy')) throw new Error('Clipboard unavailable')
    } finally {
      field.remove()
      previousFocus?.focus({ preventScroll: true })
    }
  }
}

function setupPhoneCopy() {
  all('.card-contact').forEach(contact => {
    const button = contact.querySelector('.phone-copy')
    const number = contact.querySelector('[data-edit]')
    const status = contact.querySelector('[role="status"]')
    let timer
    button.addEventListener('click', async () => {
      try {
        await copyPhoneNumber(number.innerText.trim().replace(/\s+/g, ' '))
        status.textContent = 'Номер скопирован'
      } catch {
        status.textContent = 'Не удалось скопировать'
      }
      clearTimeout(timer)
      timer = setTimeout(() => { status.textContent = '' }, 2500)
    })
  })
}

function setupRadioDock() {
  const heroButton = get('radio-button')
  const dock = get('radio-dock')
  const update = () => dock.toggleAttribute('hidden', heroButton.getBoundingClientRect().bottom > 0)
  window.addEventListener('scroll', update, { passive: true })
  window.addEventListener('resize', update)
  update()
}

function setupRadio(config) {
  const audio = get('radio')
  const buttons = all('[data-radio-toggle]')
  const heroStatus = get('radio-status')
  const dockStatus = get('radio-dock-status')
  const source = config.links.stream || (config.demoRadio ? '/demo-radio.wav' : '')
  audio.loop = !config.links.stream && config.demoRadio
  const showStatus = (message = '', error = false) => {
    feedback(heroStatus, message, error)
    dockStatus.textContent = message
    dockStatus.toggleAttribute('data-error', error)
  }
  const render = (playing, busy = false) => {
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(playing))
      button.setAttribute('aria-busy', String(busy))
      if (playing || busy) button.setAttribute('aria-label', button.textContent.trim() + ' — остановить')
      else button.removeAttribute('aria-label')
    }
  }
  let playback = 0
  let connectionTimer
  const stop = () => {
    clearTimeout(connectionTimer)
    if (!audio.hasAttribute('src')) return
    playback++
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    render(false)
    showStatus()
  }
  const failure = () => {
    stop()
    showStatus('Радио не подключилось. Нажми «Слушать радио», чтобы попробовать ещё раз.', true)
  }
  audio.addEventListener('playing', () => {
    if (audio.paused || !audio.hasAttribute('src')) return
    clearTimeout(connectionTimer)
    render(true)
    showStatus()
  })
  audio.addEventListener('pause', () => { if (audio.paused) stop() })
  audio.addEventListener('ended', () => { if (audio.ended) stop() })
  audio.addEventListener('error', () => { if (audio.error && audio.hasAttribute('src')) failure() })
  async function toggleRadio() {
    if (audio.hasAttribute('src')) return stop()
    if (!source) {
      showStatus('Радиопоток пока недоступен.', true)
      return
    }
    const request = ++playback
    audio.src = source
    render(false, true)
    showStatus('Подключаем радио…')
    connectionTimer = setTimeout(() => {
      if (request === playback) failure()
    }, 12000)
    try {
      await audio.play()
    } catch (error) {
      if (request !== playback) return
      if (error.name === 'AbortError') stop()
      else failure()
    }
  }
  for (const button of buttons) button.addEventListener('click', toggleRadio)
  return { audio, stop }
}

function setupVideo(config, radio) {
  const url = config.links.facecast
  if (!config.sections.video || !url) return
  const frame = document.createElement('iframe')
  frame.title = 'Видеоэфир ВИ FM · Facecast'
  frame.allow = 'autoplay; fullscreen; picture-in-picture'
  frame.allowFullscreen = true
  frame.loading = 'lazy'
  frame.src = url
  const origin = new URL(url).origin
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return
    let data = event.data
    if (typeof data === 'string' && data.startsWith('{')) {
      try { data = JSON.parse(data) } catch {}
    }
    const name = String(data?.event ?? data?.type ?? data?.action ?? data).toLowerCase()
    if (['play', 'playing', 'onplay', 'video_play', 'player:play'].includes(name)) radio.stop()
  })
  get('video-slot').replaceChildren(frame)
}

function setupSupport(enabled) {
  if (!enabled) return
  const trigger = get('support-trigger')
  const dialog = get('support-dialog')
  const status = get('support-status')
  const stylesheet = document.createElement('link')
  stylesheet.rel = 'stylesheet'
  stylesheet.href = '/support.css'
  document.head.append(stylesheet)
  let widget
  let opening = 0
  trigger.hidden = false
  trigger.addEventListener('click', async () => {
    if (dialog.open) return
    dialog.showModal()
    const currentOpening = ++opening
    try {
      if (!widget) {
        feedback(status, 'Открываем техподдержку…')
        const { attachSupport } = await import('./support-widget.js')
        widget ??= attachSupport(dialog)
      }
      if (dialog.open && currentOpening === opening) await widget.open()
    } catch {
      if (dialog.open && currentOpening === opening) {
        feedback(status, 'Не удалось открыть техподдержку. Закройте окно и попробуйте ещё раз.', true)
      }
    }
  })
}

function setupMusic(config) {
  const form = get('music-form')
  const status = get('music-status')
  const button = form.querySelector('button')
  let lastSong
  let requestId
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const song = form.elements.song.value.trim()
    if (!song) return feedback(status, 'Укажи исполнителя и название песни.', true)
    if (lastSong !== song || !requestId) requestId = crypto.randomUUID()
    lastSong = song
    button.disabled = true
    try {
      await api('music', 'POST', { song, id: requestId })
      requestId = null
      form.reset()
      feedback(status, config.text['music-success'] || 'Спасибо! Твоя заявка отправлена. Музыкальные желания будем исполнять в прямом эфире 22 декабря.')
    } catch (error) {
      feedback(status, error.message, true)
    } finally {
      button.disabled = false
    }
  })
}

function setupChat(config) {
  if (!config.sections.chat) return
  const form = get('chat-form')
  const feed = get('chat-feed')
  const status = get('chat-status')
  const replyTo = get('reply-to')
  let reply = null
  let lastRender = ''
  let busy = false
  let revision = 0

  const setReply = message => {
    reply = message
    replyTo.hidden = !message
    if (message) {
      replyTo.querySelector('span').textContent = 'Ответ для ' + message.name + ': ' + message.message.slice(0, 85)
      form.elements.message.focus()
    }
  }
  replyTo.querySelector('button').addEventListener('click', () => setReply(null))
  form.hidden = !config.chatOpen

  function messageItem(message) {
    const item = create('li', 'chat-message')
    if (message.replyId != null) {
      const quote = message.replyName ? message.replyName + ': ' + message.replyMessage : 'Исходное сообщение удалено'
      item.append(create('blockquote', '', quote))
    }
    item.append(create('strong', '', message.name), create('p', '', message.message))
    if (!message.approved) item.append(create('small', '', 'На модерации'))
    const actions = create('div', 'chat-actions')
    if (message.approved && config.chatOpen) {
      const respond = create('button', 'text-button', config.text['chat-reply'] || 'Ответить')
      respond.type = 'button'
      respond.addEventListener('click', () => setReply(message))
      actions.append(respond)
    }
    if (message.own) {
      const remove = create('button', 'text-button', config.text['chat-remove'] || 'Удалить')
      remove.type = 'button'
      remove.addEventListener('click', async () => {
        remove.disabled = true
        try {
          revision++
          const result = await api('chat/' + message.id, 'DELETE')
          render(result.messages)
        } catch (error) {
          feedback(status, error.message, true)
          remove.disabled = false
        }
      })
      actions.append(remove)
    }
    item.append(actions)
    return item
  }

  function render(messages) {
    const signature = JSON.stringify(messages)
    if (signature === lastRender) return
    const fromBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 36
    const scroll = feed.scrollTop
    lastRender = signature
    feed.replaceChildren(...messages.map(messageItem))
    if (fromBottom) feed.scrollTop = feed.scrollHeight
    else feed.scrollTop = scroll
  }

  async function refresh() {
    if (busy || document.hidden) return
    const initial = revision
    try {
      const result = await api('chat')
      if (initial === revision) render(result.messages)
    } catch {
      if (!lastRender) feedback(status, 'Чат временно недоступен.', true)
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (busy) return
    const button = form.querySelector('[type="submit"]')
    busy = true
    button.disabled = true
    revision++
    try {
      const result = await api('chat', 'POST', {
        name: form.elements.name.value.trim(),
        message: form.elements.message.value.trim(),
        reply: reply?.id
      })
      form.elements.message.value = ''
      setReply(null)
      render(result.messages)
      feed.scrollTop = feed.scrollHeight
      feedback(status, result.pending ? 'Сообщение отправлено на модерацию.' : '')
    } catch (error) {
      feedback(status, error.message, true)
    } finally {
      busy = false
      button.disabled = false
    }
  })

  void refresh()
  window.setInterval(refresh, 3500)
  document.addEventListener('visibilitychange', refresh)
}

function responsiveIcon(desktop, mobile) {
  const picture = create('picture')
  const source = create('source')
  source.media = '(max-width: 720px)'
  source.srcset = '/assets/vi/' + mobile + '.svg'
  const icon = create('img')
  icon.src = '/assets/vi/' + desktop + '.svg'
  icon.alt = ''
  picture.append(source, icon)
  return picture
}

function setupArchive(config, radio) {
  const records = config.archive.filter(record => record.visible)
  const list = get('archive-list')
  const audio = new Audio()
  audio.preload = 'none'
  let active
  const setPlaying = playing => {
    if (!active) return
    active.setAttribute('aria-pressed', String(playing))
    active.setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизвести')
  }
  audio.addEventListener('playing', () => setPlaying(true))
  for (const event of ['pause', 'ended', 'error']) audio.addEventListener(event, () => setPlaying(false))
  radio.audio.addEventListener('play', () => audio.pause())
  for (const record of records) {
    const item = create('li', 'archive-track panel')
    const play = create('button', 'archive-play')
    play.type = 'button'
    play.setAttribute('aria-label', 'Воспроизвести')
    play.setAttribute('aria-pressed', 'false')
    play.append(responsiveIcon('archive-play', 'archive-play-mobile'))
    const download = create('a', 'archive-download')
    download.href = record.url
    download.download = ''
    download.target = '_blank'
    download.rel = 'noopener noreferrer'
    download.setAttribute('aria-label', 'Скачать ' + record.title)
    download.append(responsiveIcon('archive-download', 'archive-download-mobile'))
    const state = create('p', 'feedback')
    state.hidden = true
    state.role = 'status'
    play.addEventListener('click', async () => {
      if (active === play && !audio.paused) return audio.pause()
      if (active !== play) {
        audio.pause()
        setPlaying(false)
        active = play
        audio.src = record.url
      }
      radio.stop()
      feedback(state)
      try { await audio.play() } catch (error) {
        if (error.name !== 'AbortError') feedback(state, 'Запись не загрузилась. Попробуй ещё раз.', true)
      }
    })
    item.append(play, create('strong', '', record.title), download, state)
    list.append(item)
  }
}

setupPhoneCopy()
const config = await loadConfig()
applySettings(config)
setupSupport(config.supportEnabled)
void playHeroIntro()
const radio = setupRadio(config)
setupRadioDock()
setupVideo(config, radio)
setupSectionEffects()
setupMusic(config)
setupChat(config)
setupArchive(config, radio)
connectQuiz(get('quiz-start'), get('quiz-stage'), config.quiz)
