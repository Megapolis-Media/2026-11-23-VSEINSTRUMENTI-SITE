import { createTreeIntro } from './hero-tree.js'

const introLength = 5750
const introPace = 1.36
const svgNS = 'http://www.w3.org/2000/svg'
const decorations = {
  'lights-left': [476, 216, [[33, 65, 7], [103, 85, 7], [173, 92, 7], [241, 89, 7], [319, 70, 7], [381, 41, 7], [429, 13, 7]]],
  'lights-right': [490, 161, [[78, 17, 8], [124, 48, 8], [181, 73, 8], [239, 89, 8], [301, 92, 8], [360, 85, 8], [419, 70, 8], [471, 51, 8]]],
  tree: [672, 692, [[379, 138, 7], [341, 174, 6], [301, 185, 7], [434, 225, 7], [380, 248, 6],
    [263, 269, 7], [301, 300, 6], [355, 313, 7], [356, 380, 7], [307, 386, 7], [460, 434, 7],
    [312, 467, 7], [257, 485, 6], [195, 500, 6], [138, 490, 7]]]
}

function svg(tag, attributes = {}) {
  const node = document.createElementNS(svgNS, tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)
  return node
}

function overlay(width, height) {
  return svg('svg', {
    class: 'hero-motion-layer', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none',
    'aria-hidden': 'true', focusable: 'false'
  })
}

function radialGradient(id, stops) {
  const gradient = svg('radialGradient', { id })
  for (const [offset, color, opacity] of stops) {
    gradient.append(svg('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }))
  }
  return gradient
}

function addBulbs(layer, name, [width, height, coordinates]) {
  const graphic = overlay(width, height)
  const definitions = svg('defs')
  const glowId = 'hero-glow-' + name
  const shadeId = 'hero-shade-' + name
  definitions.append(radialGradient(glowId, [
    [0, '#fff9e7', 1], [.2, '#fff1be', .89], [.43, '#ffbb61', .48], [.68, '#ff9e34', .19], [1, '#ff9e34', 0]
  ]), radialGradient(shadeId, [
    [0, '#2b1d0f', .97], [.35, '#2b1d0f', .94], [.62, '#211809', .62], [1, '#1a1109', 0]
  ]))
  graphic.append(definitions)
  coordinates.forEach(([cx, cy, radius], index) => {
    const delay = ((index * 7) % 17) / 10
    const style = `--bulb-tempo:${3.5 + index % 5 * .37}s;--bulb-delay:${delay}s`
    graphic.append(
      svg('circle', { cx, cy, r: radius * 2.45, fill: `url(#${shadeId})`, class: 'hero-bulb-shade', style }),
      svg('circle', { cx, cy, r: radius * 3.18, fill: `url(#${glowId})`, class: 'hero-twinkle', style })
    )
  })
  layer.append(graphic)
  return graphic
}

// The slider caps come from the console image and travel along their original slots.
const faders = [
  '131,151 151,151 167,164 166,175 145,175 136,168',
  '185,159 207,159 222,173 221,184 200,184 191,175',
  '227,150 249,150 263,163 262,175 241,175 233,166',
  '264,139 285,139 300,151 299,163 277,163 269,155',
  '322,151 344,151 358,165 357,176 335,176 326,168',
  '374,135 397,135 410,149 408,160 386,160 379,151'
]

function addConsole(layer, source) {
  const graphic = overlay(496, 284)
  const definitions = svg('defs')
  definitions.append(svg('image', {
    id: 'hero-console-original', href: source, x: -255.1424, y: -525.2864,
    width: 1440.7312, height: 809.2864, preserveAspectRatio: 'none'
  }))
  const meterScreen = '219,68 373,67 394,110 234,111'
  const screenClip = svg('clipPath', { id: 'hero-console-meter' })
  screenClip.append(svg('polygon', { points: meterScreen }))
  const meterFade = svg('linearGradient', { id: 'hero-console-glass', x2: '0%', y2: '100%' })
  meterFade.append(svg('stop', { offset: 0, 'stop-color': '#080907' }),
    svg('stop', { offset: 1, 'stop-color': '#1b170d' }))
  definitions.append(screenClip, meterFade)
  graphic.append(definitions, svg('polygon', { points: meterScreen, fill: 'url(#hero-console-glass)' }))

  const bars = svg('g', { class: 'hero-equalizer-lights', 'clip-path': 'url(#hero-console-meter)' })
  for (let index = 0; index < 12; index++) {
    const x = 246 + index * 10.1
    const end = 104 - index * .12
    const head = 21 + Math.min(index, 9) * .8
    const color = index < 5 ? '#ffe4a0' : index < 8 ? '#ffad4c' : '#ff412e'
    const points = `${x - 5},${end - head} ${x + 1},${end - head} ${x + 7},${end} ${x},${end}`
    const style = [
      `--meter-tempo:${.66 + (index * 7 % 11) * .079}s`, `--meter-offset:-${index * .071}s`,
      `--meter-low:${.15 + (index * 11 % 7) * .07}`, `--meter-peak:${.79 + (index * 5 % 7) * .03}`
    ].join(';')
    bars.append(svg('polygon', {
      points, fill: color, class: 'hero-equalizer-bar', style: style + `;filter:drop-shadow(0 0 2px ${color})`
    }))
  }
  graphic.append(bars)

  faders.forEach((points, index) => {
    const id = 'hero-console-fader-' + index
    const clip = svg('clipPath', { id })
    clip.append(svg('polygon', { points }))
    definitions.append(clip)
    const patch = svg('g', { 'clip-path': `url(#${id})` })
    // This sample is the same slider channel just above the stationary cap.
    patch.append(svg('use', { href: '#hero-console-original', transform: 'translate(13 23)' }))
    const motion = svg('g', {
      class: 'hero-fader-cap',
      style: [
        `--fader-tempo:${2.45 + index * .42}s`, `--fader-start:${index * .09}s`,
        `--fader-up-x:${-5 - index % 3}px`, `--fader-up-y:${-8 - index % 3 * 2}px`,
        `--fader-down-x:${4 + index % 2}px`, `--fader-down-y:${7 + index % 2 * 2}px`
      ].join(';')
    })
    motion.append(svg('use', { href: '#hero-console-original', 'clip-path': `url(#${id})` }))
    graphic.append(patch, motion)
  })
  layer.append(graphic)
  return graphic
}

const isOriginal = (image, name) => image?.naturalWidth
  && new URL(image.currentSrc || image.src).pathname === '/assets/vi/' + name + '.webp'

export async function playHeroIntro() {
  const root = document.documentElement
  const hero = document.querySelector('.hero')
  const frame = hero.querySelector('.hero-frame')
  const media = matchMedia('(prefers-reduced-motion: reduce)')
  if (media.matches || hero.hidden || root.dataset.heroIntro !== 'waiting') {
    delete root.dataset.heroIntro
    return
  }

  const darkHold = frame.querySelector('.hero-preview').getAnimations()
    .find(animation => animation.animationName === 'hold-dark-studio')
  const images = [...frame.querySelectorAll('.studio-scene img, .hero-sign, .radio-play img')]
  await Promise.allSettled([
    ...images.map(image => image.decode()),
    document.fonts.load('600 16px "VI Sans"'),
    document.fonts.load('400 16px "VI Sans"'),
    document.fonts.load('450 16px "VI Sans"')
  ])
  if (media.matches || hero.hidden || root.dataset.heroIntro !== 'waiting') {
    delete root.dataset.heroIntro
    return
  }

  const overlays = []
  const treeLayer = frame.querySelector('.layer-tree')
  const mixer = frame.querySelector('.layer-mixer')
  const treeImage = treeLayer.querySelector('img')
  const mixerImage = mixer.querySelector('img')
  let tree
  let request
  let end

  function discardIntro() {
    tree?.finish()
    overlays.forEach(element => element.remove())
    delete root.dataset.heroIntro
  }

  try {
    if (isOriginal(treeImage, 'tree')) {
      tree = createTreeIntro(treeLayer, treeImage)
      tree.draw(0)
    }
    if (isOriginal(mixerImage, 'mixer')) overlays.push(addConsole(mixer, mixerImage.src))
    for (const [name, placement] of Object.entries(decorations)) {
      const layer = frame.querySelector('.layer-' + name)
      if (isOriginal(layer.querySelector('img'), name)) overlays.push(addBulbs(layer, name, placement))
    }
  } catch (error) {
    discardIntro()
    console.warn('Анимация баннера недоступна.', error)
    return
  }

  await darkHold?.finished.catch(() => {})
  if (media.matches || hero.hidden || root.dataset.heroIntro !== 'waiting') {
    discardIntro()
    return
  }

  root.style.setProperty('--intro-pace', introPace)
  root.dataset.heroIntro = 'ready'
  const reveals = hero.getAnimations({ subtree: true })
    .filter(animation => animation.animationName === 'show-dark-studio')
  await Promise.allSettled(reveals.map(animation => animation.finished))
  if (media.matches || hero.hidden) {
    discardIntro()
    return
  }

  const setPaused = visible => frame.toggleAttribute('data-motion-paused', !visible || document.hidden)
  let visible = true
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    setPaused(visible)
  })
  observer.observe(frame)
  const updateVisibility = () => setPaused(visible)
  document.addEventListener('visibilitychange', updateVisibility)

  function finish() {
    cancelAnimationFrame(request)
    clearTimeout(end)
    tree?.finish()
    tree = undefined
    root.dataset.heroIntro = 'lit'
  }

  media.addEventListener('change', () => {
    if (!media.matches) return
    finish()
    discardIntro()
    delete frame.dataset.motionPaused
    observer.disconnect()
    document.removeEventListener('visibilitychange', updateVisibility)
  })

  root.dataset.heroIntro = 'playing'
  const start = performance.now()
  if (tree) {
    let last = 0
    const render = now => {
      const time = (now - start) / introPace
      if (time >= introLength) return
      if (time >= 2520 && now - last >= 1000 / 30 && visible) {
        tree.draw(time)
        last = now
      }
      request = requestAnimationFrame(render)
    }
    request = requestAnimationFrame(render)
  }
  end = setTimeout(finish, introLength * introPace)
}
