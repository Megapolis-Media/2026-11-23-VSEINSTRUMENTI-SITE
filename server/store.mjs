import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defaults, linkLabels } from '../public/settings.js'
import { validMetrikaId } from '../public/metrika-snippet.js'

export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS music (
      id TEXT PRIMARY KEY, created TEXT NOT NULL, song TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS chat (
      id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, name TEXT NOT NULL,
      message TEXT NOT NULL, created TEXT NOT NULL, reply INTEGER, approved INTEGER NOT NULL
    );
  `)
  return db
}

function storedSettings(db) {
  return JSON.parse(db.prepare('SELECT value FROM settings WHERE id = 1').get()?.value || '{}')
}

export function readSettings(db) {
  const stored = storedSettings(db)
  const links = { ...defaults.links, ...stored.links }
  links.telemost ||= defaults.links.telemost
  links.advent ||= defaults.links.advent
  return {
    ...defaults, ...stored,
    metrika: { ...defaults.metrika, ...stored.metrika },
    sections: { ...defaults.sections, ...stored.sections },
    links
  }
}

function settingLink(value, key) {
  const input = typeof value === 'string' ? value.trim() : null
  if (input === '') return ''
  if (input && input.length <= 2048) {
    if (key === 'stream' && /^\/(?![\/\\])[a-z0-9/_%?.#=&-]+$/i.test(input)) return input
    const parsed = URL.parse(input)
    if (parsed?.protocol === 'https:' && !parsed.username && !parsed.password) {
      if (key !== 'facecast' || /(^|\.)facecast\.(net|ru)$/.test(parsed.hostname)) return parsed.href
    }
  }
  const message = key === 'facecast' ? 'Укажите HTTPS-ссылку на эфир Facecast.'
    : `Проверьте HTTPS-адрес в поле «${linkLabels[key]}».`
  throw Object.assign(new Error(message), { status: 400 })
}

export function validText(value, limit) {
  return String(value ?? '').trim().slice(0, limit)
}

export function saveSettings(db, input) {
  const stored = storedSettings(db)
  if (input.phase === 'main' || input.phase === 'after') stored.phase = input.phase
  for (const key of ['chatOpen', 'moderate']) {
    if (typeof input[key] === 'boolean') stored[key] = input[key]
  }
  if (Object.hasOwn(input, 'metrika')) {
    const { id, enabled, webvisor } = input.metrika ?? {}
    if (typeof enabled !== 'boolean' || typeof webvisor !== 'boolean' ||
        (!validMetrikaId(id) && (enabled || id !== ''))) {
      throw Object.assign(new Error('Укажите номер счётчика цифрами перед включением Метрики.'), { status: 400 })
    }
    stored.metrika = { id, enabled, webvisor }
  }
  if (input.links && typeof input.links === 'object') {
    for (const key of Object.keys(linkLabels)) {
      if (!Object.hasOwn(input.links, key)) continue
      stored.links ??= {}
      stored.links[key] = settingLink(input.links[key], key)
    }
  }
  writeSettings(db, stored)
  return readSettings(db)
}

export function updateArchive(db, update) {
  const stored = storedSettings(db)
  const archive = update(stored.archive ?? [])
  stored.archive = archive
  stored.sections = { ...stored.sections, archive: archive.some(record => record.visible) }
  writeSettings(db, stored)
  return archive
}

function writeSettings(db, settings) {
  db.prepare('INSERT INTO settings (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value')
    .run(JSON.stringify(settings))
}
