export const sections = {
  header: 'Шапка', hero: 'Радио', video: 'Видео Facecast', about: 'Об эфире',
  actions: 'Как участвовать', music: 'Музыкальные заявки', quiz: 'Тест',
  chat: 'Чат', advent: 'Адвент-календарь', archive: 'Аудиоархив', footer: 'Подвал'
}

export const linkLabels = {
  stream: 'Радиопоток', facecast: 'Ссылка из src iframe Facecast',
  telegram: 'Telegram', max: 'MAX', advent: 'Адвент-календарь'
}

export const defaults = {
  phase: 'main',
  chatOpen: true,
  moderate: false,
  demoRadio: true,
  sections: Object.fromEntries(Object.keys(sections).map(key => [key, key !== 'archive'])),
  links: Object.fromEntries(Object.keys(linkLabels).map(key => [key, ''])),
  text: {},
  images: {},
  quiz: {},
  archive: []
}
