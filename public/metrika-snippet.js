export const metrikaTag = 'https://mc.yandex.ru/metrika/tag.js'
export const validMetrikaId = id => typeof id === 'string' && /^[1-9][0-9]{0,14}$/.test(id)

function brokenSnippet() {
  return new Error('Файл повреждён или содержит нестандартный код. Загрузите TXT со стандартным сниппетом Яндекса.')
}

function webvisorOption(source) {
  const tokens = /\s+|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{}\[\](),:]|[^\s{}\[\](),:'"]+/gy
  const stack = []
  const properties = []
  for (let match; (match = tokens.exec(source));) {
    const token = match[0]
    if (/^\s|^\/[/\*]/.test(token)) continue
    if (!stack.length && token !== '{') throw brokenSnippet()
    if (stack.length === 1 && stack[0] === '}' && token !== '}') properties.push(token)
    if ('{[('.includes(token)) stack.push({ '{': '}', '[': ']', '(': ')' }[token])
    if ('}])'.includes(token)) {
      if (stack.pop() !== token) throw brokenSnippet()
      if (!stack.length) {
        if (!/^\s*\)/.test(source.slice(tokens.lastIndex))) throw brokenSnippet()
        let webvisor
        for (let i = 0; i < properties.length; i += 4) {
          const [name, colon, value, comma] = properties.slice(i, i + 4)
          if (!/^(?:[\w$]+|".*"|'.*')$/.test(name) || colon !== ':' ||
              !value || value === ',' || value === ':' || (comma !== undefined && comma !== ',')) throw brokenSnippet()
          if (!/^(?:webvisor|"webvisor"|'webvisor')$/.test(name)) continue
          if (value !== 'true' && value !== 'false') throw brokenSnippet()
          if (webvisor !== undefined && webvisor !== (value === 'true')) throw brokenSnippet()
          webvisor = value === 'true'
        }
        return webvisor
      }
    }
  }
  throw brokenSnippet()
}

export function parseMetrikaSnippet(text) {
  if (!text.trim()) throw new Error('Файл пуст. Выберите TXT со сниппетом Яндекс.Метрики.')
  const ids = new Set()
  const options = new Set()
  const add = id => {
    if (!validMetrikaId(id)) throw brokenSnippet()
    ids.add(id)
  }
  for (const match of text.matchAll(/\bym\s*\(\s*([^,()]+?)\s*,\s*(['"])init\2\s*([,)]?)/g)) {
    add(match[1])
    if (!match[3]) throw brokenSnippet()
    if (match[3] === ',') {
      const option = webvisorOption(text.slice(match.index + match[0].length))
      if (option !== undefined) options.add(option)
    }
  }
  for (const [raw] of text.matchAll(/(?:https?:)?\/\/mc\.yandex\.(?:ru|com)\/(?:metrika\/tag\.js|watch\/)[^\s"'<>`\\)]+/gi)) {
    const url = new URL(raw.replace(/&amp;/gi, '&'), metrikaTag)
    if (url.pathname === '/metrika/tag.js') url.searchParams.getAll('id').forEach(add)
    if (url.pathname.startsWith('/watch/')) add(url.pathname.slice(7))
  }
  if (!ids.size) throw new Error('В файле не найден номер счётчика Яндекс.Метрики.')
  if (ids.size > 1) throw new Error('В файле указаны разные номера счётчиков. Выберите сниппет одного счётчика.')
  if (options.size > 1) throw new Error('В файле расходятся настройки Вебвизора.')
  return { id: [...ids][0], webvisor: [...options][0] }
}
