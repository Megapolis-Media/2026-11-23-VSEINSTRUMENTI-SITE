const width = 672
const height = 692

// Coordinates refer to the original crop in scene.css, including the hidden edge.
const star = new Path2D('M358 4 376.5 48 423 50 387 79 400.5 121.5 358 96.5 317.2 122 330 79.5 293 51 340 48Z')
const treetop = new Path2D([
  'M358 94C351 97 348 103 342 106C332 111 319 111 303 118',
  'Q327 130 359 127Q393 130 422 119C403 112 390 111 378 106',
  'C371 103 366 97 358 94Z'
].join(' '))
const ribbon = new Path2D([
  'M458 216 C467 228 474 242 473 262 C458 280 411 288 365 301 L281 323',
  'L278 313 C321 282 365 269 404 251 C436 239 449 229 458 216Z',
  'M224 333 C195 353 193 378 201 398 C219 430 285 451 337 456',
  'C415 475 491 536 532 554 C541 539 546 515 533 502',
  'C517 481 467 477 420 462 C362 447 331 425 281 409',
  'C243 399 222 381 217 362 C213 352 217 343 224 333Z'
].join(' '))
const ribbonFold = new Path2D('M207 363 Q210 331 246 326 L250 362 212 372Z')

// Pivot, ornament silhouette, and clean foliage sample behind each ball.
const ornaments = [
  { x: 395, y: 145, shape: 'M390 150H402V159C426 163 427 199 403 207C378 215 362 186 375 170Q381 161 390 159Z', foliage: [246, 558, 51, 61], sway: 3.8 },
  { x: 328, y: 204, shape: 'M322 212H336V221C366 222 369 267 341 276C309 285 290 256 304 234Q311 224 322 221Z', foliage: [364, 550, 65, 75], sway: -3.2 },
  { x: 262, y: 299, shape: 'M256 316H270V325C295 329 302 369 274 383C245 392 225 371 231 345Q238 330 256 325Z', foliage: [247, 554, 66, 75], sway: 3.4 },
  { x: 431, y: 268, shape: 'M424 281H440V296C484 301 488 361 452 376C416 392 386 364 389 328Q390 306 424 297Z', foliage: [288, 549, 91, 104], sway: -3.8 },
  { x: 187, y: 390, shape: 'M181 402H194V413C221 417 227 455 201 470C171 483 151 459 155 434Q161 416 181 412Z', foliage: [190, 545, 69, 78], sway: 4.1 },
  { x: 356, y: 434, shape: 'M349 454H365V470C398 476 406 519 376 538C344 555 312 525 319 497Q324 476 349 470Z', foliage: [367, 547, 84, 105], sway: -3.1 }
]

function surface() {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function layerCrop(image) {
  const canvas = surface()
  canvas.getContext('2d').drawImage(image, -.9417 * width, -.0367 * height, 2.0734 * width, 1.1321 * height)
  return canvas
}

function clippedImage(source, shape) {
  const canvas = surface()
  const context = canvas.getContext('2d')
  context.clip(shape)
  context.drawImage(source, 0, 0)
  return canvas
}

function foliagePatch(context, image, source, target, tone) {
  context.fillStyle = '#192817'
  context.fillRect(...target)
  context.filter = tone
  context.drawImage(image, ...source, ...target)
  context.filter = 'none'
}

function removeStar(original) {
  const mask = surface()
  const cut = mask.getContext('2d')
  // Cover the antialiased edge as well as the visible silhouette.
  cut.fillRect(282, 0, 155, 95)
  cut.fill(star)
  cut.lineWidth = 5
  cut.lineJoin = 'round'
  cut.stroke(star)

  const needles = surface()
  const patch = needles.getContext('2d')
  patch.save()
  patch.clip(treetop)
  foliagePatch(patch, original, [239, 556, 125, 45], [302, 93, 122, 38], 'brightness(.78) saturate(.9)')
  patch.restore()
  patch.globalCompositeOperation = 'destination-in'
  patch.drawImage(mask, 0, 0)

  const base = surface()
  const context = base.getContext('2d')
  context.drawImage(original, 0, 0)
  context.globalCompositeOperation = 'destination-out'
  context.drawImage(mask, 0, 0)
  context.globalCompositeOperation = 'source-over'
  context.drawImage(needles, 0, 0)
  return base
}

function createRibbonPatch(original, ornaments) {
  const regions = surface()
  const guide = regions.getContext('2d', { willReadFrequently: true })
  guide.fill(ribbon)
  guide.fill(ribbonFold)
  guide.lineWidth = 15
  guide.lineJoin = 'round'
  guide.stroke(ribbon)
  guide.globalCompositeOperation = 'destination-out'
  for (const index of [0, 3, 4]) guide.fill(ornaments[index].shape)
  guide.globalCompositeOperation = 'source-over'
  // The ribbon crosses the wire just above the large red ornament's silver cap.
  guide.fillRect(420, 277, 23, 12)

  const originalContext = original.getContext('2d')
  const pixels = originalContext.getImageData(0, 0, width, height).data
  const allowed = guide.getImageData(0, 0, width, height).data
  const selected = new Uint8Array(width * height)
  const bounds = { top: 209, bottom: 562, left: 188, right: 550 }

  // Color locates the fabric inside its outline. It is never used to pick replacement pixels.
  for (let y = bounds.top; y < bounds.bottom; y++) {
    for (let x = bounds.left; x < bounds.right; x++) {
      const index = y * width + x
      const offset = index * 4
      if (allowed[offset + 3] < 128 || pixels[offset + 3] < 12) continue
      const red = pixels[offset]
      const green = pixels[offset + 1]
      const blue = pixels[offset + 2]
      selected[index] = Number(red >= 21 && red - green > Math.max(8, red * .24) && red - blue > 7)
    }
  }

  const mask = surface()
  const maskContext = mask.getContext('2d')
  const coverage = maskContext.createImageData(width, height)
  for (let y = bounds.top; y < bounds.bottom; y++) {
    for (let x = bounds.left; x < bounds.right; x++) {
      const index = y * width + x
      const offset = index * 4
      if (!allowed[offset + 3]) continue
      const nearFabric = selected[index] || selected[index - 2] || selected[index + 2]
        || selected[index - width] || selected[index + width]
        || selected[index - width * 2] || selected[index + width * 2]
      if (nearFabric) coverage.data[offset + 3] = allowed[offset + 3]
    }
  }
  maskContext.putImageData(coverage, 0, 0)

  const edge = surface()
  const edgeContext = edge.getContext('2d')
  edgeContext.filter = 'blur(1.05px)'
  edgeContext.drawImage(mask, 0, 0)
  edgeContext.globalCompositeOperation = 'destination-in'
  edgeContext.filter = 'none'
  edgeContext.drawImage(regions, 0, 0)

  // Both samples come from bare needles below the decorations.
  const patch = surface()
  const context = patch.getContext('2d')
  foliagePatch(context, original, [239, 556, 223, 99], [270, 205, 212, 125], 'brightness(.87) saturate(.88)')
  foliagePatch(context, original, [145, 553, 316, 103], [185, 322, 370, 151], 'brightness(.87) saturate(.86)')

  const lower = surface()
  const lowerContext = lower.getContext('2d')
  foliagePatch(lowerContext, original, [203, 552, 256, 105], [185, 428, 370, 140], 'brightness(.89) saturate(.87)')
  const blend = lowerContext.createLinearGradient(0, 430, 0, 468)
  blend.addColorStop(0, 'transparent')
  blend.addColorStop(1, '#fff')
  lowerContext.globalCompositeOperation = 'destination-in'
  lowerContext.fillStyle = blend
  lowerContext.fillRect(0, 0, width, height)
  context.drawImage(lower, 0, 0)
  context.globalCompositeOperation = 'destination-in'
  context.drawImage(edge, 0, 0)
  return patch
}

function drawRibbonPatch(context, patch, progress) {
  // Reveal the original ribbon with a soft edge moving from bottom to top.
  const line = Math.floor(570 - 382 * progress)
  const feather = 18
  const solid = line - feather
  context.drawImage(patch, 0, 0, width, solid, 0, 0, width, solid)
  for (let band = 0; band < 6; band++) {
    const y = solid + band * 3
    context.globalAlpha = 1 - (band + 1) / 7
    context.drawImage(patch, 0, y, width, 3, 0, y, width, 3)
  }
  context.globalAlpha = 1
}

function createOrnamentPatch(original, { shape, foliage, bounds }) {
  const patch = surface()
  const context = patch.getContext('2d')
  context.clip(shape)
  foliagePatch(context, original, foliage, bounds, 'brightness(.78) saturate(.85)')
  return patch
}

const progress = (time, start, end) => Math.min(1, Math.max(0, (time - start) / (end - start)))
const ease = t => t * t * (3 - 2 * t)

export function createTreeIntro(layer, image) {
  const original = layerCrop(image)
  const starImage = clippedImage(original, star)
  const bareTreetop = removeStar(original)
  const details = ornaments.map((item, index) => {
    const shape = new Path2D(item.shape)
    const bounds = [
      [367, 149, 59, 64], [296, 211, 71, 70], [225, 316, 77, 78],
      [383, 280, 100, 112], [151, 401, 77, 85], [312, 452, 95, 106]
    ][index]
    return {
      ...item, shape,
      patch: createOrnamentPatch(original, { ...item, shape, bounds }),
      sprite: clippedImage(original, shape)
    }
  })
  const ribbonPatch = createRibbonPatch(original, details)
  const frame = surface()
  const context = frame.getContext('2d')
  frame.className = 'hero-motion-layer hero-tree-composite'
  layer.append(frame)
  layer.dataset.motionComposite = ''

  function draw(time) {
    const turn = progress(time, 2920, 4760)
    const turning = turn > 0 && turn < 1
    context.clearRect(0, 0, width, height)
    context.drawImage(turning ? bareTreetop : original, 0, 0)
    const ribbonProgress = ease(progress(time, 2720, 5210))
    if (ribbonProgress < 1) drawRibbonPatch(context, ribbonPatch, ribbonProgress)

    if (turning) {
      const angle = Math.PI * 2 * ease(turn)
      const face = Math.cos(angle)
      context.save()
      context.translate(359, 66)
      context.scale((face < 0 ? -1 : 1) * Math.max(.07, Math.abs(face)), 1)
      context.filter = `brightness(${.78 + Math.abs(face) * .22})`
      context.drawImage(starImage, -359, -66)
      context.restore()
    }

    details.forEach((ornament, index) => {
      const step = progress(time, 2520 + index * 75, 4910 + index * 65)
      if (step === 0 || step === 1) return
      const swing = Math.sin(step * Math.PI * 5) * (1 - step) * ornament.sway * Math.PI / 180
      context.drawImage(ornament.patch, 0, 0)
      context.save()
      context.translate(ornament.x, ornament.y)
      context.rotate(swing)
      context.drawImage(ornament.sprite, -ornament.x, -ornament.y)
      context.restore()
    })
  }

  return {
    draw,
    finish() {
      frame.remove()
      delete layer.dataset.motionComposite
    }
  }
}
