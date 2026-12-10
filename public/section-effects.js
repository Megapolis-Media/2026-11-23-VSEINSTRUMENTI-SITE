const svgNamespace = 'http://www.w3.org/2000/svg'
const artPath = '/assets/vi/'
const glintPath = 'M 0 -12 Q 1 -1 9 0 Q 1 1 0 12 Q -1 1 -9 0 Q -1 -1 0 -12 Z'

function svg(tag, attributes = {}) {
  const element = document.createElementNS(svgNamespace, tag)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
  return element
}

function gradient(defs, tag, attributes, stops) {
  const element = svg(tag, attributes)
  for (const [offset, color, opacity = 1] of stops) {
    element.append(svg('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }))
  }
  defs.append(element)
}

function addSparkles(overlay, defs, id, bulbs, { stars = [], bokeh = [], brighter = false, prominent = false } = {}) {
  const glow = prominent ? [
    [0, '#fffefa'], [.19, '#fff8db', .99], [.38, '#ffdc91', .85],
    [.62, '#ffb347', .48], [.84, '#ffa333', .16], [1, '#ffa333', 0],
  ] : brighter ? [
    [0, '#fffdf5'], [.23, '#fff0bd', .92], [.49, '#ffcb77', .52], [.76, '#ffb452', .19], [1, '#ffb452', 0],
  ] : [
    [0, '#fff5db'], [.25, '#ffdc9b', .54], [.57, '#ffbe64', .19], [1, '#ffb452', 0],
  ]
  gradient(defs, 'radialGradient', { id: id + '-glow' }, glow)
  gradient(defs, 'radialGradient', { id: id + '-shade' }, [
    [0, '#79380d', .56], [.34, '#804718', .48], [.7, '#aa621f', .13], [1, '#aa621f', 0],
  ])
  if (bokeh.length) {
    gradient(defs, 'radialGradient', { id: id + '-bokeh-glow' }, [
      [0, '#fffaf2'], [.32, '#fff3ec', .92], [.58, '#ffebe2', .67], [.81, '#ffddd6', .23],
      [1, '#ffddd6', 0],
    ])
  }

  function addLights(points, brightness, shape) {
    const softFocus = shape === 'bokeh'
    const glowId = id + (softFocus ? '-bokeh-glow' : '-glow')
    for (const [index, [x, y, radius]] of points.entries()) {
      const light = svg('g', { transform: 'translate(' + x + ' ' + y + ')' })
      light.style.setProperty('--spark-tempo', (softFocus ? 3.5 : 2.7) + (index * 7 % 13) / 6 + 's')
      light.style.setProperty('--spark-delay', -(index * 13 % 19) / 5 - brightness + 's')
      light.style.setProperty('--spark-brightness', brightness)
      if (!softFocus) {
        light.append(svg('circle', { class: 'section-light-shade', r: radius * .62, fill: 'url(#' + id + '-shade)' }))
      }
      const spark = svg('g', { class: 'section-spark' })
      spark.append(svg('circle', { r: radius * (prominent ? 1.62 : brighter ? 1.43 : 1.22), fill: 'url(#' + glowId + ')' }))
      if (shape === 'star') {
        spark.append(svg('path', {
          d: glintPath,
          fill: '#fff5df',
          transform: 'scale(' + radius / 20 + ')',
        }))
      }
      light.append(spark)
      overlay.append(light)
    }
  }

  addLights(bokeh, 1, 'bokeh')
  addLights(bulbs, prominent || brighter ? 1 : .91, 'bulb')
  addLights(stars, .96, 'star')
}

function addGleam(overlay, defs, id, outline, box, delay = '-.6s') {
  const { x, y, width, height, travel, intensity = .60 } = box
  const clip = svg('clipPath', { id: id + '-clip' })
  clip.append(svg('path', { d: outline, 'clip-rule': 'evenodd' }))
  defs.append(clip)
  gradient(defs, 'linearGradient', { id: id + '-silver' }, [
    [0, '#b9d1ff', 0], [.35, '#d6e5ff', intensity * .2], [.5, '#fffaf3', intensity],
    [.63, '#d6e5ff', intensity * .267],
    [1, '#b9d1ff', 0],
  ])
  const surface = svg('g', { 'clip-path': 'url(#' + id + '-clip)' })
  const highlight = svg('g', { class: 'section-gleam' })
  highlight.style.setProperty('--gleam-travel', travel + 'px')
  highlight.style.setProperty('--gleam-delay', delay)
  highlight.append(svg('rect', {
    x, y, width, height, fill: 'url(#' + id + '-silver)',
    transform: 'rotate(21 ' + (x + width / 2) + ' ' + (y + height / 2) + ')',
  }))
  surface.append(highlight)
  overlay.append(surface)
}

function addGlints(overlay, glow, points, color = '#fff3de') {
  for (const [index, [x, y, radius]] of points.entries()) {
    const glint = svg('g', { class: 'specular-glint', transform: 'translate(' + x + ' ' + y + ')' })
    glint.style.setProperty('--glint-delay', -(index * 1.27 + .8) + 's')
    glint.style.setProperty('--glint-tempo', 3.9 + (index % 8) * .29 + 's')
    glint.append(
      svg('circle', { r: radius, fill: 'url(#' + glow + ')' }),
      svg('path', { d: glintPath, fill: color, transform: 'scale(' + radius / 16 + ')' }),
    )
    overlay.append(glint)
  }
}

function addMusicEffects(overlay, defs, id, source) {
  addSparkles(overlay, defs, id, [
    [176,4,8], [187,12,8], [201,16,8], [215,25,7], [225,25,7], [232,35,7],
    [245,39,9], [257,40,7], [267,36,9], [279,48,8], [299,50,8], [314,48,8],
    [322,50,7], [343,40,9], [360,44,9], [373,34,8], [386,39,8], [397,31,9],
    [412,30,8], [419,21,9], [435,19,8], [443,8,9], [456,8,8], [581,8,8], [587,7,8],
    [592,19,7], [608,19,8], [621,35,8], [631,38,10], [648,37,8], [661,49,9],
    [678,50,8], [694,53,9], [716,42,10], [733,36,8],
  ], { prominent: true })

  gradient(defs, 'linearGradient', { id: 'music-meter-screen', x2: '0%', y2: '100%' }, [
    [0, '#100b0b'], [.72, '#140d08'], [1, '#25170f'],
  ])
  overlay.append(svg('path', {
    d: 'M 390 321 L 445 322 Q 448 322 446 326 L 440 339 Q 439 342 435 342 L 370 341 Q 365 340 368 336 L 375 324 Q 376 321 379 321 Z',
    fill: 'url(#music-meter-screen)',
  }))

  const barHeights = [9, 12, 14, 16, 15, 13, 12, 11, 9, 7, 6, 4]
  for (const [index, height] of barHeights.entries()) {
    const color = index < 5 ? '#ff4725' : index < 8 ? '#ffb04e' : '#fff1c1'
    const channel = svg('g', { transform: 'translate(' + (373 + index * 5.05) + ' ' + (337 + index * .07) + ') skewX(-17)' })
    const bar = svg('rect', { class: 'section-meter-bar', y: -height, width: 3.18, height, rx: .65, fill: color })
    bar.style.filter = 'drop-shadow(0 0 1.8px ' + color + ')'
    bar.style.setProperty('--meter-low', .29 + (index * 3 % 8) * .043)
    bar.style.setProperty('--meter-peak', .82 + (index * 7 % 5) * .07)
    bar.style.setProperty('--meter-tempo', .56 + (index * 7 % 11) * .065 + 's')
    bar.style.setProperty('--meter-offset', -index * .12 + 's')
    channel.append(bar)
    overlay.append(channel)
  }

  const original = 'music-console-original'
  defs.append(svg('image', { id: original, href: source, width: 734, height: 496 }))
  // The cutouts reuse the faders and adjacent sections of their tracks from the illustration.
  const faders = [
    ['354,354 356,353 367,353 369,355 368,360 364,365 353,365 352,362 352,358', -9, 16],
    ['380,360 389,359 392,360 391,364 388,369 387,371 380,371 378,369 378,366', -10, 15],
    ['409,356 417,355 420,357 419,361 415,365 408,365 406,363 407,359', 9, -15],
    ['428,361 436,360 439,361 438,365 435,370 427,370 425,368 425,365', -10, 16],
    ['448,366 457,365 459,367 458,372 455,375 447,375 445,373 445,370', 10, -16],
    ['474,362 483,361 487,362 486,366 482,371 474,371 471,369 471,365', -9, 15],
  ]

  for (const [index, [points, trackX, trackY]] of faders.entries()) {
    const clipId = 'music-fader-' + index
    const clip = svg('clipPath', { id: clipId })
    clip.append(svg('polygon', { points }))
    defs.append(clip)
    const track = svg('g', { 'clip-path': 'url(#' + clipId + ')' })
    track.append(svg('use', { href: '#' + original, transform: 'translate(' + trackX + ' ' + trackY + ')' }))
    const cap = svg('g', { class: 'section-fader-cap' })
    const cutout = svg('use', { href: '#' + original, 'clip-path': 'url(#' + clipId + ')' })
    cap.append(cutout)
    const travel = 2.8 + (index * 3 % 5) * .52
    cap.style.setProperty('--fader-up-x', travel * .57 + 'px')
    cap.style.setProperty('--fader-up-y', -travel + 'px')
    cap.style.setProperty('--fader-down-x', -travel * .59 + 'px')
    cap.style.setProperty('--fader-down-y', travel * 1.05 + 'px')
    cap.style.setProperty('--fader-tempo', 2.8 + (index * 7 % 11) * .24 + 's')
    cap.style.setProperty('--fader-offset', -index * .47 + 's')
    overlay.append(track, cap)
  }
}

function addQuizEffects(overlay, defs, id) {
  addSparkles(overlay, defs, id, [
    [12,208,15], [25,214,11], [42,196,12], [49,228,11], [34,234,11], [69,211,18], [88,190,17],
    [49,296,16], [42,331,11], [107,324,15], [109,350,10], [145,340,14], [180,354,12],
    [220,345,14], [245,360,13], [291,356,12], [367,352,13], [406,357,12], [669,357,15],
    [620,111,12], [628,144,16], [662,111,15], [671,160,20],
  ], { prominent: true })

  addGleam(overlay, defs, 'quiz-ribbon',
    'M 504 231 L 521 218 Q 530 208 539 218 Q 549 226 551 244 L 560 244 Q 568 213 588 207 Q 596 204 605 215 L 624 240 Q 631 251 618 257 L 607 260 Q 647 263 654 310 L 646 312 Q 643 285 625 273 L 601 266 Q 616 279 622 310 L 602 300 L 584 322 Q 576 285 559 265 L 549 267 Q 531 271 509 270 L 510 263 L 518 258 Q 497 254 504 242 Z',
    { x: 528, y: 189, width: 92, height: 145, travel: 130, intensity: .96 })
}

function addAdventEffects(overlay, defs, id) {
  addSparkles(overlay, defs, id, [
    [47,175,10], [70,169,10], [87,175,10], [101,176,10], [110,189,12], [31,233,10],
    [44,220,9], [66,231,9], [97,252,11], [111,264,14], [19,255,12], [29,263,11], [51,270,11],
    [49,278,12], [123,225,12], [151,239,10], [139,263,12], [1060,156,15], [1099,144,12],
    [1102,163,18], [1128,160,12], [1136,155,10], [1081,161,9], [1061,184,9], [1027,214,14],
    [1068,232,15], [1085,217,9], [1098,230,14], [1100,270,13], [1178,278,15], [1153,253,13],
    [1190,240,13], [1140,206,9],
  ], {
    prominent: true,
    stars: [
      [81,83,28], [1098,75,38], [15,101,12], [1183,151,18], [195,219,10], [991,192,15],
    ],
    bokeh: [
      [51,49,18], [130,81,8], [148,112,16], [182,87,27], [187,136,18], [225,112,15],
      [276,141,16], [304,48,8], [385,20,13], [776,12,7], [832,47,14], [914,97,23],
      [914,204,21], [938,53,13], [951,170,23], [976,11,11], [1006,162,20], [1013,23,12],
      [1012,72,17], [1020,111,18], [1181,32,12], [1140,13,7], [1170,90,9], [1194,12,9],
      [14,167,11], [38,131,12], [160,202,9], [211,251,13], [1010,202,10], [1183,231,12],
    ],
  })

  addGlints(overlay, id + '-glow', [
    [88,235,10], [136,255,6.6], [1010,232,7.3], [1122,237,9.1], [1139,245,5.5],
  ])
  const snow = svg('g', { class: 'advent-snow-shine' })
  gradient(defs, 'radialGradient', { id: id + '-snow-glow' }, [
    [0, '#fff'], [.35, '#fafdff', .99], [.66, '#bddcff', .72], [1, '#c7e1ff', 0],
  ])
  addGlints(snow, id + '-snow-glow', [
    [18,293,3], [41,298,3.8], [67,289,2.4], [83,306,4], [106,300,3], [134,310,2.8],
    [171,306,4.1], [190,316,3], [228,301,3], [254,313,4.2], [289,296,3.6], [323,306,2.5],
    [349,304,4.2], [375,313,2.8], [401,320,3.5], [453,330,3.1], [491,333,2.6], [548,338,3.4],
    [612,331,3.3], [674,329,2.6], [723,316,4], [758,311,2.7], [782,306,3.9], [812,313,2.7],
    [856,315,4], [880,304,2.9], [910,300,3.7], [936,309,2.8], [961,284,3.7], [987,291,2.9],
    [1015,302,4.4], [1037,288,2.7], [1064,286,3.8], [1084,311,4.1], [1117,284,3], [1135,299,4.2],
    [1166,319,2.6], [1183,309,3.9], [1191,295,2.8], [1177,347,3.4], [1046,344,3.5],
  ].map(([x, y, radius]) => [x, y, radius * 2.12]), '#fff')
  overlay.append(snow)
}

function addListenEffects(overlay, defs, id) {
  addSparkles(overlay, defs, id, [
    [608,27,10], [635,28,8], [632,60,15], [605,77,14], [576,87,14], [629,120,8],
    [626,173,9], [638,163,8], [21,325,9], [60,319,11], [129,309,10], [159,305,11],
    [191,309,10], [130,333,10], [190,333,9], [255,326,10], [354,330,11], [468,333,10], [569,325,12],
  ], { prominent: true })
  addGleam(overlay, defs, 'listen-headphones', [
    'M 441 185 C 470 138 507 116 532 117 C 568 112 584 143 574 175 L 568 174 C 576 143 561 117 533 121 C 507 119 475 140 445 187 Z',
    'M 563 178 L 575 139 Q 598 148 598 183 L 593 198 L 566 188 Z',
    'M 487 307 C 468 279 489 231 515 213 Q 536 199 556 209 L 554 218 Q 529 214 508 244 C 492 266 492 289 501 303 Z',
    'M 525 301 C 514 281 524 253 540 241 Q 560 232 580 246 L 573 258 L 575 272 L 565 287 L 569 296 Q 546 305 525 301 Z',
  ].join(' '), { x: 475, y: 109, width: 94, height: 215, travel: 112, intensity: .98 }, '-1.1s')
  addGlints(overlay, id + '-glow', [[534,118,6.6], [572,170,5.8], [522,216,7.4]])
}

function addCallEffects(overlay, defs, id) {
  addSparkles(overlay, defs, id, [
    [635,75,15], [609,97,12], [632,265,14], [606,279,12], [622,300,10], [628,338,12],
    [30,312,12], [95,292,12], [88,316,11], [137,284,11],
  ], { prominent: true })
  addGleam(overlay, defs, 'call-large-ribbon', [
    'M 387 172 C 387 165 398 157 408 157 C 418 157 426 167 431 179 L 439 179 C 447 166 457 157 466 157 Q 476 159 480 168 Q 482 181 469 188 Q 452 194 438 188 L 428 187 Q 407 196 389 183 Q 387 179 387 172 Z',
    'M 396 166 Q 409 165 422 181 Q 406 187 396 179 Z M 444 181 Q 458 168 468 166 Q 468 181 456 184 Z',
    'M 399 194 L 426 187 L 436 189 L 417 195 L 417 245 L 406 244 L 399 230 Z M 443 188 L 467 188 L 474 193 L 474 296 L 460 299 L 460 195 Z',
  ].join(' '), { x: 410, y: 147, width: 51, height: 158, travel: 62, intensity: .92 }, '-.5s')
  addGleam(overlay, defs, 'call-small-ribbon', [
    'M 350 236 Q 352 227 363 227 Q 370 227 376 238 L 381 238 Q 388 226 395 227 Q 405 227 405 235 Q 405 245 389 245 L 382 242 Q 372 248 353 243 Q 349 241 350 236 Z',
    'M 354 234 Q 362 232 371 243 Q 358 244 354 238 Z M 385 242 Q 391 234 397 233 Q 397 241 385 242 Z',
    'M 355 249 L 378 243 L 383 244 L 366 250 L 366 282 L 355 277 Z M 383 242 L 404 248 L 404 302 L 395 302 L 395 248 Z',
  ].join(' '), { x: 364, y: 216, width: 32, height: 92, travel: -41, intensity: .9 }, '-4.1s')

  const neon = svg('g', { class: 'call-neon', fill: 'none', 'stroke-linecap': 'round' })
  const lines = [
    { class: 'call-ring', d: 'M 557 131 C 572 131 581 143 579 156 C 577 170 561 181 547 180 C 533 179 524 169 528 156 C 531 143 543 131 557 131 Z', 'stroke-dasharray': '24 26', pathLength: 100 },
    { class: 'call-ring', d: 'M 555 138 Q 574 138 571 158 Q 569 170 554 173', 'stroke-dasharray': '29 71', pathLength: 100 },
    { class: 'call-wave', d: 'M 489 239 C 524 213 549 251 591 215' },
    { class: 'call-ring', d: 'M 480 280 L 509 115 Q 512 99 535 99 L 586 98', 'stroke-dasharray': '42 58', pathLength: 100 },
  ]
  for (const line of lines) {
    neon.append(
      svg('path', { ...line, stroke: '#ff2e16', 'stroke-width': 8, opacity: .77, style: 'filter:blur(3px)' }),
      svg('path', { ...line, stroke: '#ff3b23', 'stroke-width': 3.1, opacity: .86, style: 'filter:blur(1px)' }),
      svg('path', { ...line, stroke: '#ffe2cd', 'stroke-width': 1.35, style: 'filter:drop-shadow(0 0 2px #ff482c)' }),
    )
  }
  overlay.append(neon)
}

function addGreetEffects(overlay, defs, id) {
  addSparkles(overlay, defs, id, [
    [633,92,16], [603,113,15], [598,128,12], [565,142,14], [537,154,15],
    [633,281,13], [630,324,12], [626,354,12], [14,307,10], [18,317,10],
    [8,347,10], [106,305,11], [99,328,10], [146,296,11], [257,297,11],
  ], { prominent: true })
  addGleam(overlay, defs, 'greet-red-ribbon', [
    'M 479 178 C 478 169 491 157 504 154 C 517 149 528 164 536 181 L 548 183 C 551 172 562 157 577 155 C 590 156 604 167 605 174 C 606 192 588 204 562 196 L 550 193 L 536 196 C 515 199 478 195 479 178 Z',
    'M 496 169 Q 507 168 527 186 Q 501 192 496 169 Z M 558 184 Q 571 170 584 169 Q 591 186 571 189 Z',
    'M 497 207 Q 514 201 524 199 L 526 253 L 498 263 Z M 580 199 L 601 201 L 601 302 L 581 315 Z',
  ].join(' '), { x: 504, y: 144, width: 65, height: 178, travel: 95, intensity: .95 }, '-.4s')
  addGleam(overlay, defs, 'greet-white-ribbon', [
    'M 387 210 Q 390 194 404 197 Q 416 200 421 214 L 432 214 Q 440 198 453 200 Q 464 199 469 213 Q 471 229 438 225 L 426 223 Q 396 232 387 217 Z',
    'M 395 208 Q 402 200 417 217 Q 403 220 395 213 Z M 437 217 Q 449 205 457 209 Q 456 220 437 217 Z',
    'M 411 225 L 432 223 L 416 233 L 415 329 L 395 326 L 394 234 Z',
  ].join(' '), { x: 406, y: 189, width: 44, height: 148, travel: -57, intensity: .98 }, '-3s')
  addGleam(overlay, defs, 'greet-small-ribbon', [
    'M 446 260 Q 448 251 465 246 Q 480 244 490 264 L 499 264 Q 509 245 522 247 C 541 250 533 270 521 276 Q 514 277 503 273 L 484 272 Q 453 284 446 267 Z',
    'M 456 259 Q 467 256 480 267 Q 463 271 456 259 Z M 505 266 Q 514 256 522 257 Q 521 271 505 266 Z',
    'M 466 278 L 484 274 L 482 340 L 465 336 Z',
  ].join(' '), { x: 465, y: 235, width: 45, height: 110, travel: 62, intensity: .94 }, '-5.6s')
}

export function setupSectionEffects() {
  const canObserve = 'IntersectionObserver' in window
  const observer = canObserve ? new IntersectionObserver(entries => {
    for (const entry of entries) entry.target.toggleAttribute('data-effects-offscreen', !entry.isIntersecting)
  }, { rootMargin: '64px' }) : null
  const effects = {
    'music-card': ['music', 734, 496, addMusicEffects],
    'quiz-card': ['quiz', 692, 692 * 2 / 3, addQuizEffects],
    'advent-card': ['advent', 1200, 400, addAdventEffects],
    'listen-card': ['listen', 640, 640 * 1086 / 1931, addListenEffects],
    'call-card': ['call', 640, 640 * 1083 / 1882, addCallEffects],
    'greet-card': ['greet', 640, 640 * 1138 / 1919, addGreetEffects],
    'quiz-extension': ['quiz-floor', 730, 730 * 764 / 1608,
      (overlay, defs, id) => addSparkles(overlay, defs, id, [[75,281,11], [183,276,12], [393,270,15], [671,265,17]], { brighter: true }), 'meet', 'quiz-extension'],
    'quiz-branch': ['quiz-branch', 172, 242,
      (overlay, defs, id) => addSparkles(overlay, defs, id, [[125,69,12], [135,101,20], [164,40,8]], { brighter: true }), 'meet', 'quiz-extension-mobile']
  }

  function watch(target) {
    if (!observer) return
    target.setAttribute('data-effects-offscreen', '')
    observer.observe(target)
  }

  function mount(image, source, [id, width, height, addEffects, fit = 'slice', file = id]) {
    const url = new URL(source, location.href)
    if (url.origin !== location.origin ||
      ![artPath + file + '.webp', artPath + file + '.png'].includes(url.pathname)) return

    const overlay = svg('svg', {
      class: [image.className, 'section-effects', id + '-effects'].filter(Boolean).join(' '),
      viewBox: '0 0 ' + width + ' ' + height,
      preserveAspectRatio: 'xMidYMid ' + fit,
      'aria-hidden': 'true',
      focusable: 'false',
    })
    const defs = svg('defs')
    overlay.append(defs)
    addEffects(overlay, defs, id, source)
    image.after(overlay)

    const panel = image.closest('.action-card, .feature, .advent-panel')
    if (!panel.hasAttribute('data-effects-offscreen')) watch(panel)
  }

  function activate(target) {
    if (target.matches('.background-branch')) {
      target.setAttribute('data-art-ready', '')
      watch(target)
      return
    }

    const source = target.dataset.src
    target.src = source
    const effect = effects[target.dataset.image]
    if (effect && target.decode) void target.decode().then(() => mount(target, source, effect)).catch(() => {})
  }

  const loader = canObserve ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      loader.unobserve(entry.target)
      activate(entry.target)
    }
  }, { rootMargin: '120px' }) : null

  for (const target of document.querySelectorAll('.background-branch, img[data-src]')) {
    if (target.closest('[hidden]')) continue
    if (loader) loader.observe(target)
    else activate(target)
  }
}
