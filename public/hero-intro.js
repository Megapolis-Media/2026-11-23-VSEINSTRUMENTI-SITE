const introLength = 5750
const introPace = 1.36
const revealLength = 280
const minimumVisibility = .15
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

function isOriginal(image, name) {
  if (!image?.complete || !image.naturalWidth) return false
  const source = new URL(image.src)
  return source.origin === location.origin && source.pathname === '/assets/vi/' + name + '.webp'
}

async function decodeStudio(image, deadline) {
  const remaining = deadline - performance.now()
  if (remaining <= 0) return false
  let timeout
  try {
    return await Promise.race([
      image.decode().then(() => true, () => false),
      new Promise(resolve => { timeout = setTimeout(() => resolve(false), remaining) })
    ])
  } finally { clearTimeout(timeout) }
}

export async function playHeroIntro() {
  const root = document.documentElement
  const hero = document.querySelector('.hero')
  const frame = hero.querySelector('.hero-frame')
  const media = matchMedia('(prefers-reduced-motion: reduce)')
  const overlays = []
  const treeLayer = frame.querySelector('.layer-tree')
  const mixer = frame.querySelector('.layer-mixer')
  const treeImage = treeLayer.querySelector('img')
  const mixerImage = mixer.querySelector('img')
  const optionalLoads = new AbortController()
  let createTreeIntro
  let tree
  let treeAttempted = false
  let request
  let previousFrame
  let elapsed = 0
  let visible = false
  let observer

  function cancelFrame() {
    if (request !== undefined) cancelAnimationFrame(request)
    request = undefined
    previousFrame = undefined
  }

  function finishTree() {
    tree?.finish()
    tree = undefined
  }

  function discardIntro() {
    cancelFrame()
    finishTree()
    optionalLoads.abort()
    observer?.disconnect()
    document.removeEventListener('visibilitychange', updateVisibility)
    media.removeEventListener?.('change', updateMotion)
    overlays.forEach(element => element.remove())
    delete hero.dataset.motionPaused
    delete frame.dataset.motionPaused
    delete root.dataset.heroIntroDeadline
    delete root.dataset.heroIntro
  }

  function updateMotion() {
    if (media.matches) discardIntro()
  }

  function optionalEffect(create) {
    try { create() }
    catch (error) { console.warn('Часть анимации баннера недоступна.', error) }
  }

  function mountOverlays() {
    function whenOriginal(image, name, create) {
      const mount = () => { if (isOriginal(image, name)) optionalEffect(create) }
      if (image.complete) mount()
      else image.addEventListener('load', mount, { once: true, signal: optionalLoads.signal })
    }
    whenOriginal(mixerImage, 'mixer', () => overlays.push(addConsole(mixer, mixerImage.currentSrc || mixerImage.src)))
    for (const [name, placement] of Object.entries(decorations)) {
      const layer = frame.querySelector('.layer-' + name)
      whenOriginal(layer.querySelector('img'), name, () => overlays.push(addBulbs(layer, name, placement)))
    }
  }

  function prepareTree() {
    if (treeAttempted || !createTreeIntro || !isOriginal(treeImage, 'tree')) return
    treeAttempted = true
    optionalEffect(() => {
      tree = createTreeIntro(treeLayer, treeImage)
      try { tree.draw(0) } catch (error) { finishTree(); throw error }
    })
  }

  let lastTreeFrame = 0
  function render(now) {
    request = undefined
    if (document.hidden || !visible) return cancelFrame()
    elapsed += previousFrame === undefined ? 0 : now - previousFrame
    previousFrame = now

    if (root.dataset.heroIntro === 'ready' && elapsed >= revealLength) {
      prepareTree()
      root.dataset.heroIntro = 'playing'
      elapsed = 0
      previousFrame = undefined
    }
    const time = elapsed / introPace
    if (root.dataset.heroIntro === 'playing' && time < 1900) prepareTree()
    if (root.dataset.heroIntro === 'playing' && time >= introLength) {
      finishTree()
      root.dataset.heroIntro = 'lit'
      return
    }
    if (tree && time >= 2520 && elapsed - lastTreeFrame >= 1000 / 30) {
      optionalEffect(() => {
        try { tree.draw(time) } catch (error) { finishTree(); throw error }
      })
      lastTreeFrame = elapsed
    }
    request = requestAnimationFrame(render)
  }

  function updateVisibility() {
    const paused = document.hidden || !visible
    hero.toggleAttribute('data-motion-paused', paused)
    frame.toggleAttribute('data-motion-paused', paused)
    if (paused) return cancelFrame()
    if (root.dataset.heroIntro === 'armed') {
      mountOverlays()
      root.dataset.heroIntro = 'ready'
    }
    if (request === undefined && root.dataset.heroIntro !== 'lit') request = requestAnimationFrame(render)
  }

  try {
    if (media.matches || hero.hidden || root.dataset.heroIntro !== 'waiting' || !('IntersectionObserver' in window)) {
      return discardIntro()
    }
    void import('./hero-tree.js').then(module => { createTreeIntro = module.createTreeIntro })
      .catch(error => console.warn('Анимация ёлки недоступна.', error))
    const studio = frame.querySelector(matchMedia('(max-width: 720px)').matches
      ? '.layer-studio-center img' : '.layer-studio img')
    const decoded = await decodeStudio(studio, Number(root.dataset.heroIntroDeadline))
    if (!decoded || media.matches || hero.hidden || root.dataset.heroIntro !== 'waiting') return discardIntro()

    root.style.setProperty('--intro-pace', introPace)
    delete root.dataset.heroIntroDeadline
    root.dataset.heroIntro = 'armed'
    updateVisibility()
    observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= minimumVisibility
      updateVisibility()
    }, { threshold: minimumVisibility })
    observer.observe(frame)
    media.addEventListener?.('change', updateMotion)
    document.addEventListener('visibilitychange', updateVisibility)
  } catch (error) {
    discardIntro()
    console.warn('Анимация баннера недоступна.', error)
  }
}
