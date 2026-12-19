import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { archiveExtensions, archiveFileLimit, archiveLimit } from '../public/archive-settings.js'
import { readSettings, updateArchive, validText } from './store.mjs'

const mediaPrefix = '/media/archive/'
const uploadName = /^[a-f0-9-]{36}\.(mp3|m4a|ogg|wav)$/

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
  let pending = 0
  const archiveFull = () => problem(409, 'В архиве можно хранить до 30 записей.')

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
      if (readSettings(db).archive.length + pending >= archiveLimit) throw archiveFull()

      const directory = join(uploads, 'archive')
      const name = `${randomUUID()}.${format}`
      const temporary = join(directory, name + '.part')
      const target = join(directory, name)
      pending++
      let renamed = false
      let saved = false
      try {
        await mkdir(directory, { recursive: true })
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
        pending--
        if (!saved) await rm(renamed ? target : temporary, { force: true }).catch(console.error)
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
