import { setupMetrika } from './metrika.js'

const status = document.getElementById('metrika-status')
try {
  const response = await fetch('/api/config', { cache: 'no-store' })
  if (!response.ok) throw new Error()
  const { metrika } = await response.json()
  setupMetrika(metrika, (message, error) => {
    status.textContent = message
    status.toggleAttribute('data-error', error)
  })
} catch {
  status.textContent = 'Не удалось получить настройки сайта. Повторите проверку позже.'
  status.setAttribute('data-error', '')
}
