export const sections = {
  header: 'Шапка', hero: 'Радио', video: 'Видео Facecast', about: 'Об эфире',
  actions: 'Как участвовать', music: 'Музыкальные заявки', quiz: 'Тест',
  chat: 'Чат', advent: 'Адвент-календарь', archive: 'Аудиоархив', footer: 'Подвал'
}

export const linkLabels = {
  stream: 'Радиопоток', facecast: 'Ссылка на эфир Facecast',
  telemost: 'Яндекс Телемост', advent: 'Адвент-календарь'
}

export const defaults = {
  phase: 'main',
  chatOpen: true,
  moderate: false,
  demoRadio: true,
  metrika: { enabled: false, id: '', webvisor: false },
  sections: Object.fromEntries(Object.keys(sections).map(key => [key, key !== 'archive'])),
  links: {
    facecast: 'https://facecast.net/w/nuag69',
    stream: 'https://m7m128.hostingradio.ru:8074/vseinstrumentym7m128.mp3',
    telemost: 'https://telemost.360.yandex.ru/join#b9e64c48-121f-49c2-a96d-e3eeb3ce05fb',
    advent: 'https://861163.tilda.ws/advent'
  },
  text: {},
  images: {},
  quiz: {},
  archive: []
}
