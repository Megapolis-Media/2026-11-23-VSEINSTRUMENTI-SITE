import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defaults, linkLabels, sections } from '../public/settings.js'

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

export function readSettings(db) {
  const stored = JSON.parse(db.prepare('SELECT value FROM settings WHERE id = 1').get()?.value || '{}')
  return {
    ...defaults, ...stored,
    sections: { ...defaults.sections, ...stored.sections },
    links: { ...defaults.links, ...stored.links }
  }
}

function url(value, local = false) {
  const input = String(value ?? '').trim().slice(0, 2048)
  if (local && /^\/(?![\/\\])[a-z0-9/_%?.#=&-]+$/i.test(input)) return input
  try {
    const parsed = new URL(input)
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href
  } catch {}
  return ''
}

export function validText(value, limit) {
  return String(value ?? '').trim().slice(0, limit)
}

function entries(data, normalize) {
  return Object.fromEntries(Object.entries(data ?? {}).slice(0, 300)
    .filter(([key]) => /^[a-z0-9-]{1,70}$/.test(key))
    .map(([key, value]) => [key, normalize(value)]))
}

export function saveSettings(db, input) {
  const links = Object.fromEntries(Object.keys(linkLabels).map(key => [key, url(input.links?.[key], key === 'stream')]))
  if (links.facecast && !/(^|\.)facecast\.(net|ru)$/.test(new URL(links.facecast).hostname)) {
    throw Object.assign(new Error('Укажи ссылку из кода встраивания Facecast.'), { status: 400 })
  }
  const settings = {
    phase: input.phase === 'after' ? 'after' : 'main',
    chatOpen: input.chatOpen !== false, moderate: input.moderate === true, demoRadio: input.demoRadio === true,
    sections: Object.fromEntries(Object.keys(sections).map(key => [key, input.sections?.[key] ?? defaults.sections[key]])),
    links,
    text: entries(input.text, value => validText(value, 1600)),
    images: entries(input.images, value => url(value, true)),
    quiz: entries(input.quiz, value => validText(value, 1600)),
    archive: (Array.isArray(input.archive) ? input.archive : []).slice(0, 40).map(item => ({
      title: validText(item.title, 220), url: url(item.url, true), visible: item.visible !== false
    })).filter(item => item.title && item.url)
  }
  db.prepare('INSERT INTO settings (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value')
    .run(JSON.stringify(settings))
  return settings
}
