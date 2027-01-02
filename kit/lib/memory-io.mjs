// The file side of `taskdesk memory sync` (lib/memsync.mjs): list, read and write one memory folder.
// Only node: built-ins and the one whole-file write (writeatomic.cjs, built-ins only too), because the same source also
// runs on the server: memsync sends this file's text, with writeatomic.cjs's and the secret mask's texts in place of their
// imports, to `node --input-type=module -e` over ssh, so the server needs no particular kit version for it.
// Never deletes a memory file. A file it replaces is copied to the backup folder first, and it writes only when the
// file is still the one the plan saw (sha1), so a file an agent changed in the meantime is left alone. Every earlier
// copy of a note, here and in lib/memstore.mjs (the backup of a replaced file, the trash), is written by `oldCopy`,
// through the one secret mask.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { writeFileAtomic } from './writeatomic.cjs'
import { maskSecrets } from './secretmask.mjs'

/** Memory files: one folder, *.md, no dot files (writeatomic.cjs's temp files start with a dot). */
export const MEMORY_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]*\.md$/
/** Backup folders (one per run that replaced something) kept per side. */
export const KEEP_BACKUPS = 30

export const expandHome = d => d.replace(/^~(?=\/|$)/, os.homedir())

/** Writes an earlier copy of a note: the sync's backup of a file it replaces, a copy in .trash/ (`toTrash`). Its text
 *  goes through the one secret mask (secretmask.mjs), so no old copy keeps a key, token or password in clear, also of a
 *  note written by hand or before a check knew its format. Every old copy is written here and nowhere else. */
export function oldCopy(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeFileAtomic(file, maskSecrets(text), { mode: 0o600 })
}

/** What the trash keeps: the newest `copies`, none older than `days`, at most `perNote` copies of one note (a note the
 *  nightly run changes every day does not push the forgotten ones out). */
export const TRASH = { copies: 200, days: 180, perNote: 10 }

function pruneTrash(dir, now = Date.now()) {
  const items = fs.readdirSync(dir).filter((x) => /^\d+-/.test(x)).sort()
  const old = now - TRASH.days * 24 * 3600_000
  const ofNote = new Map()
  for (const x of [...items].reverse()) {
    const n = x.replace(/^\d+-/, '')
    ofNote.set(n, (ofNote.get(n) ?? 0) + 1)
    if (ofNote.get(n) > TRASH.perNote) fs.rmSync(path.join(dir, x), { force: true })
  }
  items.forEach((x, i) => {
    if (i < items.length - TRASH.copies || Number(x.split('-')[0]) < old) fs.rmSync(path.join(dir, x), { force: true })
  })
}

/** A copy of a note into .trash/ as `<at>-<file>` (`oldCopy`), then the trash pruned to `TRASH`. Every copy into the
 *  trash goes through here: the store's (an earlier version, a forgotten note, the copy an import replaces) and the
 *  sync's (a note forgotten on the other side). */
export function toTrash(dir, file, text, at = Date.now()) {
  const trash = path.join(dir, '.trash')
  oldCopy(path.join(trash, `${at}-${file}`), text)
  pruneTrash(trash, at)
}
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex')

/** The tombstones of a folder (lib/memstore.mjs): { name.md: ms it was forgotten }. */
export function readTombstones(dir) {
  try {
    const t = JSON.parse(fs.readFileSync(path.join(expandHome(dir), '.tombstones.json'), 'utf8'))
    return t && typeof t === 'object' ? t : {}
  } catch {
    return {}
  }
}

/** { exists, files: { name: { mtimeMs, sha } }, tombstones } */
export function listMemory(dir) {
  dir = expandHome(dir)
  if (!fs.existsSync(dir)) return { exists: false, files: {}, tombstones: {} }
  const files = {}
  for (const name of fs.readdirSync(dir)) {
    if (!MEMORY_NAME.test(name)) continue
    const p = path.join(dir, name)
    const st = fs.lstatSync(p)
    if (!st.isFile()) continue
    files[name] = { mtimeMs: Math.floor(st.mtimeMs), sha: sha1(fs.readFileSync(p)) }
  }
  return { exists: true, files, tombstones: readTombstones(dir) }
}

/** { name: { content (base64), mtimeMs, sha } } for the names that exist. */
export function readMemory(dir, names) {
  dir = expandHome(dir)
  const out = {}
  for (const name of names) {
    if (!MEMORY_NAME.test(name)) throw new Error(`Not a memory file name: ${name}`)
    const p = path.join(dir, name)
    let buf, st
    try {
      st = fs.lstatSync(p)
      if (!st.isFile()) continue
      buf = fs.readFileSync(p)
    } catch (e) {
      if (e.code === 'ENOENT') continue
      throw e
    }
    out[name] = { content: buf.toString('base64'), mtimeMs: Math.floor(st.mtimeMs), sha: sha1(buf) }
  }
  return out
}

/**
 * files: [{ name, content (base64), mtimeMs, expect: sha1 the file has now, or null when it must not exist }].
 * Returns { name: 'ok' | 'same' | 'changed' }: 'changed' = the file is no longer what the plan saw; not written.
 */
export function writeMemory(dir, { files, backup }) {
  dir = expandHome(dir)
  // The store keeps the folder and its notes private (lib/memstore.mjs, 0o700 and 0o600) and only the person may read
  // them; a folder this side makes, and every note it brings or replaces, stay as private, also on a server where other
  // people have an account of their own.
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const results = {}
  let backupDir = null
  for (const f of files) {
    if (!MEMORY_NAME.test(f.name)) throw new Error(`Not a memory file name: ${f.name}`)
    const p = path.join(dir, f.name)
    const buf = Buffer.from(f.content, 'base64')
    let current = null
    try {
      current = sha1(fs.readFileSync(p))
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    if (current === sha1(buf)) {
      results[f.name] = 'same'
      continue
    }
    if (current !== f.expect) {
      results[f.name] = 'changed'
      continue
    }
    if (current !== null) {
      if (!backupDir) backupDir = expandHome(backup)
      oldCopy(path.join(backupDir, f.name), fs.readFileSync(p, 'utf8'))
    }
    writeFileAtomic(p, buf, { mode: 0o600, mtimeMs: f.mtimeMs })
    results[f.name] = 'ok'
  }
  if (backupDir) pruneBackups(path.dirname(backupDir))
  return results
}

/**
 * A note forgotten on the other side (its tombstone is newer than this copy): moved to .trash here too, with a tombstone,
 * as lib/memstore.mjs's forget does (`toTrash`: its text through the one secret mask, the trash pruned to its caps). Only when it is still the file the plan saw (sha1). Returns { name: 'ok'|'changed'|'gone' }.
 */
export function removeMemory(dir, { names, at }) {
  dir = expandHome(dir)
  const results = {}
  const stones = readTombstones(dir)
  for (const { name, expect } of names) {
    if (!MEMORY_NAME.test(name) || name === 'MEMORY.md') throw new Error(`Not a memory file name: ${name}`)
    const p = path.join(dir, name)
    let current = null
    try {
      current = sha1(fs.readFileSync(p))
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    if (current === null) {
      results[name] = 'gone'
      continue
    }
    if (current !== expect) {
      results[name] = 'changed'
      continue
    }
    toTrash(dir, name, fs.readFileSync(p, 'utf8'), at)
    fs.rmSync(p)
    stones[name] = at
    results[name] = 'ok'
  }
  if (Object.values(results).includes('ok')) {
    writeFileAtomic(path.join(dir, '.tombstones.json'), JSON.stringify(stones, null, 2), { mode: 0o600 })
  }
  return results
}

function pruneBackups(parent) {
  const runs = fs.readdirSync(parent).filter(n => /^\d{8}-\d{6}/.test(n)).sort()
  for (const old of runs.slice(0, Math.max(0, runs.length - KEEP_BACKUPS))) fs.rmSync(path.join(parent, old), { recursive: true, force: true })
}
