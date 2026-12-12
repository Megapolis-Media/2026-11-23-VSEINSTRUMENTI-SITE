import { metrikaTag, validMetrikaId } from './metrika-snippet.js'

const domains = new Set(['radio-vi.ru', 'www.radio-vi.ru'])
const initialized = new WeakSet()

export function setupMetrika(settings, report, page = window) {
  const { location, document } = page
  const check = typeof report === 'function'
  if (check ? location.pathname !== '/metrika-check.html' : !['/', '/index.html'].includes(location.pathname)) return

  const { enabled, id, webvisor } = settings ?? {}
  if (!validMetrikaId(id)) return report?.('В настройках нет номера счётчика.', true)
  const show = (message, error = false) => report?.(`Счётчик №${id}. ${message}`, error)
  if (!enabled) return show('Счётчик выключен в настройках.')
  if (location.protocol !== 'https:' || !domains.has(location.hostname) ||
      page.top !== page || new URLSearchParams(location.search).has('preview')) {
    return show('На этом адресе боевой счётчик заблокирован. Проверьте подключение на опубликованном HTTPS-сайте.')
  }
  if (initialized.has(document)) return
  initialized.add(document)

  page.ym ??= function () {
    (page.ym.a ??= []).push(arguments)
  }
  page.ym.l ??= Date.now()
  const script = document.createElement('script')
  script.src = metrikaTag
  script.async = true
  if (check) {
    const event = `yacounter${id}inited`
    let loaded = false
    let finished = false
    const finish = (message, error = false) => {
      if (finished) return
      finished = true
      page.clearTimeout(timeout)
      document.removeEventListener(event, ready)
      show(message, error)
    }
    const ready = () => finish('Скрипт загружен, счётчик инициализирован. Проверочный просмотр отключён.')
    document.addEventListener(event, ready, { once: true })
    const timeout = page.setTimeout(() => finish(loaded
      ? 'Скрипт загружен, подтверждение инициализации не получено.'
      : 'Истекло время ожидания загрузки скрипта Яндекса.', true), 10000)
    script.addEventListener('load', () => { loaded = true }, { once: true })
    script.addEventListener('error', () => finish('Не удалось загрузить скрипт Яндекса.', true), { once: true })
    show('Загружаем официальный скрипт Яндекса…')
  }
  const options = check
    ? { defer: true, triggerEvent: true, webvisor: false, clickmap: false, trackLinks: false, accurateTrackBounce: false }
    : { webvisor: webvisor === true }
  page.ym(Number(id), 'init', options)
  document.head.append(script)
}
