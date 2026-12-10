const form = document.getElementById('admin-login')
const errorMessage = document.getElementById('login-error')
const passwordField = form.elements.password
const submit = form.querySelector('button')

passwordField.addEventListener('input', () => {
  if (!passwordField.hasAttribute('aria-invalid')) return
  passwordField.removeAttribute('aria-invalid')
  errorMessage.textContent = ''
})

form.addEventListener('submit', async event => {
  event.preventDefault()
  errorMessage.textContent = ''
  submit.disabled = true
  let signedIn = false
  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: passwordField.value })
    })
    if (!response.ok) {
      const { error } = await response.json()
      errorMessage.textContent = error || 'Не удалось войти. Повторите попытку.'
      if (response.status === 401) {
        passwordField.setAttribute('aria-invalid', 'true')
        passwordField.focus()
        passwordField.select()
      }
      return
    }
    signedIn = true
    window.location.replace('/admin')
  } catch {
    errorMessage.textContent = 'Нет связи с сервером. Повторите попытку.'
  } finally {
    if (!signedIn) submit.disabled = false
  }
})
