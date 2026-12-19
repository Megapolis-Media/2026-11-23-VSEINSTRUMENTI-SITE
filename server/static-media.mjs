import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

const encode = {
  br: promisify(brotliCompress),
  gzip: promisify(gzip)
}
const compressionCache = new Map()

function chooseEncoding(header = '') {
  const weights = new Map()
  for (const token of header.toLowerCase().split(',')) {
    const [name, weight] = token.trim().split(/\s*;\s*/, 2)
    if (name) weights.set(name, weight === undefined ? 1 : Number(weight.replace(/^q=/, '')))
  }
  const weight = name => weights.get(name) ?? weights.get('*') ?? 0
  const supported = weight('br') >= weight('gzip') ? 'br' : 'gzip'
  return weight(supported) > 0 && weight(supported) >= (weights.get('identity') ?? 0) ? supported : ''
}

function rangeOf(header) {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/)
  return match && (match[1] || match[2]) ? match : null
}

export function sendRaw(request, response, size, type, read, range = rangeOf(request.headers.range)) {
  const start = range ? (range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))) : 0
  const end = range?.[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (range && (start >= size || end < start)) {
    response.writeHead(416, { 'Content-Range': 'bytes */' + size, 'Accept-Ranges': 'bytes' }).end()
    return
  }
  const headers = { 'Content-Type': type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' }
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  response.writeHead(range ? 206 : 200, headers)
  if (request.method === 'HEAD' || !size) response.end()
  else read(start, end)
}

function encodeFile(file, modified, encoding) {
  const key = file + ':' + modified + ':' + encoding
  if (compressionCache.has(key)) return compressionCache.get(key)
  const options = encoding === 'br' ? { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } } : {}
  const job = readFile(file).then(body => encode[encoding](body, options)).catch(error => {
    compressionCache.delete(key)
    throw error
  })
  compressionCache.set(key, job)
  if (compressionCache.size > 32) compressionCache.delete(compressionCache.keys().next().value)
  return job
}

export async function serveStatic(request, response, { file, metadata, type, asset, media, mediaId }) {
  const modified = metadata.mtime.toUTCString()
  const ifRange = request.headers['if-range']
  const mediaTag = mediaId && `"${mediaId}-${metadata.size}-${metadata.mtimeMs}"`
  const range = !ifRange || ifRange === modified || ifRange === mediaTag ? rangeOf(request.headers.range) : null
  const compressible = metadata.size >= 1024 && metadata.size <= 256 * 1024
    && /^(text\/|image\/svg\+xml)/.test(type)
  const encoding = !range && compressible ? chooseEncoding(request.headers['accept-encoding']) : ''
  if (compressible) response.setHeader('Vary', 'Accept-Encoding')

  if (!response.hasHeader('Cache-Control')) {
    const etag = mediaTag ?? `W/"${metadata.size.toString(16)}-${Math.trunc(metadata.mtimeMs).toString(16)}-${encoding}"`
    response.setHeader('Cache-Control', asset ? 'public, max-age=3600' : media ? 'private, no-cache, no-transform' : 'no-cache')
    response.setHeader('ETag', etag)
    response.setHeader('Last-Modified', modified)
    const ifNoneMatch = request.headers['if-none-match']
    const unchanged = ifNoneMatch !== undefined
      ? ifNoneMatch.split(',').some(tag => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === etag.replace(/^W\//, ''))
      : Date.parse(request.headers['if-modified-since']) >= Date.parse(modified)
    if (unchanged) return response.writeHead(304).end()
  }

  if (encoding) {
    const body = await encodeFile(file, metadata.mtimeMs, encoding)
    response.writeHead(200, {
      'Content-Type': type, 'Content-Encoding': encoding, 'Content-Length': body.length
    })
    return response.end(request.method === 'HEAD' ? undefined : body)
  }

  return sendRaw(request, response, metadata.size, type, (start, end) => {
    const stream = createReadStream(file, { start, end })
    stream.on('error', () => response.destroy())
    response.on('close', () => stream.destroy())
    stream.pipe(response)
  }, range)
}
