const form = document.getElementById('admin-login')
const errorMessage = document.getElementById('login-error')
const submit = form.querySelector('button')

form.addEventListener('submit', async event => {
  event.preventDefault()
  const credentials = Object.fromEntries(new FormData(form))
  errorMessage.textContent = ''
  submit.disabled = true
  let signedIn = false
  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials)
    })
    if (!response.ok) {
      const { error } = await response.json()
      errorMessage.textContent = error || 'Не удалось войти. Повторите попытку.'
      if (response.status === 401) {
        form.elements.password.select()
        form.elements.password.focus()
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
