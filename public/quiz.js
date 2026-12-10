export const questions = [
  ['До Нового года остался час. Что делаешь?', [
    'Проверяю, всё ли готово. И ещё раз проверяю. На всякий случай.',
    'Включаю музыку погромче. Кто-то же должен запустить праздник!',
    'Придумываю, как сделать этот вечер ещё интереснее. Кажется, есть идея!',
    'Объявляю подготовку завершённой. Всё, теперь я официально отдыхаю!'
  ]],
  ['Тебе выдали волшебную кнопку. Что она умеет?', [
    'Закрывает все задачи одним нажатием.', 'Собирает любимых людей за одним столом.',
    'Находит идеальный подарок для любого человека.', 'Отменяет будильники до конца каникул.'
  ]],
  ['Какая твоя суперсила в подготовке праздника?', [
    'У меня список, план и запасной план. И все три работают.',
    'Могу раскачать даже тех, кто собирался просто посидеть.',
    'Даже из обычной идеи сделаю то, о чём будут вспоминать весь год.',
    'Умею вовремя сказать: «Всё, хватит готовиться, пора праздновать!»'
  ]],
  ['Собираем праздничный набор. Что положишь первым?', [
    'Мультитул. Потому что «мало ли что» — это вполне реальный сценарий.',
    'Портативную колонку. Плейлист сам себя не включит!',
    'Что-нибудь неожиданное. Пусть сначала все спросят: «А это зачем?»',
    'Мягкий плед. Уют — тоже важная часть комплектации.'
  ]],
  ['Какую фразу особенно хочется услышать в конце декабря?', [
    '«Всё готово. Даже раньше срока!»', '«Без тебя было бы совсем не то!»',
    '«Ничего себе! Как ты это придумал?!»', '«Всё, рабочие вопросы — уже в следующем году!»'
  ]]
]

export const results = [
  [
    'Всё под контролем', '«Лучше проверить дважды, чем искать скотч в полночь»',
    'Ты из тех людей, с которыми даже самая безумная идея становится вполне реализуемым планом. У тебя всё предусмотрено: от запасной гирлянды до запасного плана на случай, если запасная гирлянда не поможет.',
    'мультитул, чек-лист и железное спокойствие.'
  ],
  [
    'Праздник на максимум', '«Ну что, добавим громкости?»',
    'Ты умеешь создавать настроение буквально из ничего. Достаточно включить музыку, собрать своих — и обычный вечер уже превращается в событие. Главное, чтобы кто-нибудь вовремя напомнил, что завтра тоже выходной.',
    'колонка, плейлист и бесконечный заряд энергии.'
  ],
  [
    'Генератор безумных идей', '«А что, если попробовать по-другому?»',
    'Пока остальные выбирают между двумя вариантами, ты уже придумал третий. Ты умеешь находить необычное в самых обычных вещах и превращать спонтанные идеи в события, о которых потом рассказывают друзьям. С тобой даже привычный праздник может пойти по совершенно новому сценарию — и это здорово!',
    'генератор идей, коробка сюрпризов и кнопка «А давайте попробуем!».'
  ],
  [
    'Режим отдыха активирован', '«Всё успеем. Но уже после праздников»',
    'Ты знаешь главный секрет идеального Нового года: иногда лучшее решение — перестать решать задачи. Плед, любимый фильм, что-нибудь вкусное — и пусть весь мир немного подождёт. Ты это заслужил!',
    'плед, термокружка и официальное разрешение только отдыхать!'
  ]
]

export const quizLabels = {
  next: 'Далее', back: 'Назад', repeat: 'Пройти ещё раз', close: 'Закрыть результат',
  kicker: 'Твоя новогодняя комплектация:', kit: 'В комплекте:', brand: 'ВИ.FM', slogan: 'Вместе в Новый год!'
}

export const quizFields = {
  ...quizLabels,
  ...Object.fromEntries(questions.flatMap(([title, answers], index) => [
    [`question-${index}`, title], ...answers.map((answer, option) => [`answer-${index}-${option}`, answer])
  ])),
  ...Object.fromEntries(results.flatMap((result, index) =>
    result.map((value, field) => [`result-${index}-${field}`, value])
  ))
}

export function winningType(answers) {
  const scores = [0, 0, 0, 0]
  for (const answer of answers) scores[answer]++
  const high = Math.max(...scores)
  return answers.findLast(answer => scores[answer] === high)
}

function node(tag, className, content) {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (content) element.textContent = content
  return element
}

export function connectQuiz(start, stage, messages) {
  const text = key => messages[key] || quizFields[key]
  let answers = []
  let step = 0
  let finished = false

  const focus = heading => {
    heading.tabIndex = -1
    heading.focus({ preventScroll: true })
    stage.scrollIntoView({ block: 'start' })
  }

  function button(label, handler, classes = 'button') {
    const control = node('button', classes, text(label))
    control.type = 'button'
    control.addEventListener('click', handler)
    return control
  }

  function reset() {
    answers = []
    step = 0
    finished = false
    showQuestion()
  }

  function showResult() {
    finished = true
    const index = winningType(answers)
    const result = node('article', 'quiz-result')
    const story = node('div')
    const heading = node('h3', '', text(`result-${index}-0`))
    story.append(node('p', 'result-kicker', text('kicker')), heading,
      node('p', 'result-motto', text(`result-${index}-1`)), node('p', '', text(`result-${index}-2`)))
    const brand = node('p', 'result-brand')
    brand.append(node('strong', '', text('brand')), node('span', '', text('slogan')))
    const close = button('close', () => {
      stage.hidden = true
      start.setAttribute('aria-expanded', 'false')
      start.focus()
    }, 'quiz-result-close')
    close.setAttribute('aria-label', text('close'))
    const icon = node('span', '', '×')
    icon.setAttribute('aria-hidden', 'true')
    close.replaceChildren(icon)
    result.append(story, close, node('p', 'result-kit', text('kit') + ' ' + text(`result-${index}-3`)), button('repeat', reset), brand)
    stage.replaceChildren(result)
    focus(heading)
  }

  function showQuestion() {
    const progress = node('progress')
    progress.max = questions.length
    progress.value = step + 1
    progress.setAttribute('aria-label', 'Прогресс теста')
    const heading = node('h3', '', text(`question-${step}`))
    heading.id = 'quiz-question'
    const options = node('fieldset', 'quiz-answers')
    options.setAttribute('aria-labelledby', heading.id)
    const nav = node('div', 'quiz-nav')
    const last = step === questions.length - 1
    const next = button('next', () => { step++; showQuestion() })
    next.disabled = answers[step] === undefined
    questions[step][1].forEach((_, index) => {
      const label = node('label', 'quiz-option')
      const input = node('input')
      input.type = 'radio'
      input.name = 'quiz-answer'
      input.checked = answers[step] === index
      input.addEventListener('change', () => {
        answers[step] = index
        next.disabled = false
        if (last) showResult()
      })
      label.append(input, node('span', '', text(`answer-${step}-${index}`)))
      options.append(label)
    })
    if (step > 0) nav.append(button('back', () => { step--; showQuestion() }, 'button button-white'))
    if (!last) nav.append(next)
    stage.replaceChildren(node('span', 'quiz-progress', `${step + 1}/${questions.length}`), progress, heading, options, nav)
    focus(heading)
  }

  start.addEventListener('click', () => {
    stage.hidden = false
    start.setAttribute('aria-expanded', 'true')
    if (finished) showResult()
    else showQuestion()
  })
}
