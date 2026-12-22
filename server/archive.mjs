import { randomUUID } from 'node:crypto'
import { createWriteStream, mkdirSync, readdirSync, statfsSync, statSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { archiveExtensions, archiveFileLimit, archiveLimit } from '../public/archive-settings.js'
import { readSettings, updateArchive, validText } from './store.mjs'

const mediaPrefix = '/media/archive/'
const uploadName = /^[a-f0-9-]{36}\.(mp3|m4a|ogg|wav)$/
const archiveQuota = archiveLimit * archiveFileLimit
const reserveMiB = Number(process.env.VI_ARCHIVE_MIN_FREE_MIB ?? 5120)
if (!Number.isSafeInteger(reserveMiB) || reserveMiB < 1) throw new Error('Invalid VI_ARCHIVE_MIN_FREE_MIB')
const reserveBytes = BigInt(reserveMiB) * 1024n * 1024n

export function archiveDownload(record) {
  if (!uploadName.test(record.filename) || record.url !== mediaPrefix + record.filename) return
  const extension = extname(record.filename)
  const title = record.title.replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, '_').trim() || 'audio'
  const filename = encodeURIComponent((title + extension).toWellFormed()).replace(/['()*]/g,
    character => '%' + character.charCodeAt(0).toString(16).toUpperCase())
  return `attachment; filename="audio${extension}"; filename*=UTF-8''${filename}`
}

async function matchesFormat(path, extension) {
  const file = await open(path, 'r')
  const header = Buffer.alloc(12)
  try {
    const { bytesRead } = await file.read(header)
    if (bytesRead < header.length) return false
    switch (extension) {
      case 'mp3': return header.toString('ascii', 0, 3) === 'ID3' ||
        (header[0] === 255 && (header[1] & 0xe6) === 0xe2)
      case 'm4a': return header.toString('ascii', 4, 8) === 'ftyp'
      case 'ogg': return header.toString('ascii', 0, 4) === 'OggS'
      case 'wav': return header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WAVE'
    }
  } finally {
    await file.close()
  }
}

export function createArchive(db, uploads, problem) {
  const pending = new Map()
  const archiveFull = () => problem(409, `В архиве можно хранить до ${archiveLimit} записей.`)

  return {
    async upload(request, filename) {
      const size = Number(request.headers['content-length'])
      if (!Number.isSafeInteger(size) || size <= 0) throw problem(400, 'Не удалось определить размер аудиофайла.')
      if (size > archiveFileLimit) throw problem(413, 'Размер аудиофайла превышает 35 МБ.')
      const originalName = (filename ?? '').split(/[/\\]/).pop()
      const extension = extname(originalName)
      const format = extension.slice(1).toLowerCase()
      if (!archiveExtensions.includes(format)) throw problem(415, 'Выберите аудиофайл MP3, M4A, OGG или WAV.')
      const title = validText(originalName.slice(0, -extension.length).replace(/[\x00-\x1f\x7f]/g, ''), 220)
      if (!title) throw problem(400, 'Укажите название в имени файла.')
      if (readSettings(db).archive.length + pending.size >= archiveLimit) throw archiveFull()

      const directory = join(uploads, 'archive')
      mkdirSync(directory, { recursive: true })
      const reserved = [...pending.values()].reduce((total, bytes) => total + bytes, 0)
      let used = 0
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (!entry.isFile() || pending.has(entry.name) || pending.has(entry.name.replace(/\.part$/, ''))) continue
        used += statSync(join(directory, entry.name), { throwIfNoEntry: false })?.size ?? 0
      }
      if (used + reserved + size > archiveQuota) {
        throw problem(507, 'Лимит места для аудиоархива исчерпан (1750 МиБ). Удалите ненужные записи.')
      }
      const disk = statfsSync(directory, { bigint: true })
      if (disk.bavail * disk.bsize - BigInt(reserved + size) < reserveBytes) {
        throw problem(507, 'Загрузка остановлена для сохранения резерва диска. Обратитесь к администратору сервера.')
      }
      const name = `${randomUUID()}.${format}`
      const temporary = join(directory, name + '.part')
      const target = join(directory, name)
      pending.set(name, size)
      let renamed = false
      let saved = false
      try {
        await pipeline(request, createWriteStream(temporary, { flags: 'wx' }))
        if (!await matchesFormat(temporary, format)) throw problem(415, 'Содержимое файла не соответствует его формату.')
        await rename(temporary, target)
        renamed = true
        const archive = updateArchive(db, records => {
          if (records.length >= archiveLimit) throw archiveFull()
          return [...records, { title, url: mediaPrefix + name, visible: true, filename: name }]
        })
        saved = true
        return archive
      } finally {
        if (!saved) await rm(renamed ? target : temporary, { force: true }).catch(console.error)
        pending.delete(name)
      }
    },

    async remove(url) {
      let removed
      const archive = updateArchive(db, records => {
        const index = records.findIndex(record => record.url === url)
        if (index < 0) throw problem(404, 'Запись не найдена.')
        removed = records[index]
        return records.toSpliced(index, 1)
      })
      if (uploadName.test(removed.filename) && removed.url === mediaPrefix + removed.filename &&
          !archive.some(record => record.url === removed.url)) {
        await rm(join(uploads, 'archive', removed.filename), { force: true }).catch(console.error)
      }
      return archive
    }
  }
}
