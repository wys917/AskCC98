import { DatabaseSync } from 'node:sqlite'
import { closeSync, lstatSync, openSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const PAGE = 10
const safeId = v => Number.isSafeInteger(v) && v > 0
const safeOffset = v => Number.isSafeInteger(v) && v >= 0

function integer(value, test, name, max = Number.MAX_SAFE_INTEGER) {
  if (!test(value) || value > max) throw new Error('invalid ' + name)
  return value
}
const id = (v, name) => integer(v, safeId, name)
const offset = v => integer(v, safeOffset, 'offset', 1_000_000)

// CC98 desktop shows ten floors per page; floor 10 uses anchor #0.
export function floorLink(topicId, floor) {
  return 'https://www.cc98.org/topic/' + id(topicId, 'topicId') + '/' +
    (Math.floor((id(floor, 'floor') - 1) / PAGE) + 1) + '#' + floor % PAGE
}

export function openIndex(path) {
  if (path !== ':memory:') {
    const dir = dirname(path)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const own = st => !process.getuid || st.uid === process.getuid()
    const dirStat = lstatSync(dir)
    if (!dirStat.isDirectory() || !own(dirStat) || (dirStat.mode & 0o077))
      throw new Error('author index directory must be private (0700)')
    try { closeSync(openSync(path, 'wx', 0o600)) } catch (e) { if (e.code !== 'EEXIST') throw e }
    const st = lstatSync(path)
    if (!st.isFile() || !own(st) || (st.mode & 0o077) || st.nlink !== 1)
      throw new Error('author index must be a private regular file (0600)')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner (slot INTEGER PRIMARY KEY CHECK(slot=1), uid INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS floors (
      topic_id INTEGER NOT NULL, source_offset INTEGER NOT NULL, post_id INTEGER NOT NULL,
      uid INTEGER NOT NULL, floor INTEGER NOT NULL, time TEXT NOT NULL,
      PRIMARY KEY(topic_id, source_offset)
    );
    CREATE INDEX IF NOT EXISTS floors_by_uid ON floors(uid, time DESC, topic_id DESC, source_offset DESC);
    CREATE TABLE IF NOT EXISTS scans (
      topic_id INTEGER NOT NULL, page_offset INTEGER NOT NULL, row_count INTEGER NOT NULL,
      checked_at TEXT NOT NULL, PRIMARY KEY(topic_id, page_offset)
    );`)
  return db
}

function shape(rows) {
  if (!Array.isArray(rows) || rows.length > PAGE) throw new Error('unexpected CC98 floor page')
  return rows
}

function named(row, topicId) {
  return row?.isAnonymous === false && row.isDeleted === false &&
    safeId(row.userId) && safeId(row.id) && safeId(row.floor) &&
    (row.topicId == null || row.topicId === topicId)
}

function time(value) {
  if (typeof value !== 'string') return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

export async function accountFor(api) {
  return id((await api.get('/me'))?.id, 'logged-in UID')
}

function checkOwner(db, uid, initialize = false) {
  if (initialize) db.prepare('INSERT OR IGNORE INTO owner(slot,uid) VALUES(1,?)').run(uid)
  if (db.prepare('SELECT uid FROM owner WHERE slot=1').get()?.uid !== uid)
    throw new Error('author index does not belong to the logged-in account')
}

export async function indexTopic(db, api, { topicId, from = 0, pages = 1 },
    { signal, pause = () => wait(2500, undefined, { signal }) } = {}) {
  id(topicId, 'topicId')
  offset(from)
  if (from % PAGE) throw new Error('offset must be a multiple of 10')
  integer(pages, safeId, 'pages', 3)
  checkOwner(db, await accountFor(api), true)
  const remove = db.prepare('DELETE FROM floors WHERE topic_id=? AND source_offset>=? AND source_offset<?')
  const put = db.prepare('INSERT INTO floors VALUES(?,?,?,?,?,?)')
  const scan = db.prepare('INSERT OR REPLACE INTO scans VALUES(?,?,?,?)')
  let indexed = 0, fetchedPages = 0, at = from
  for (let i = 0; i < pages; i++, at += PAGE) {
    // No retry loop or follow-on discovery. Each invocation is capped at three pages.
    await pause()
    const rows = shape(await api.posts(topicId, at, PAGE))
    db.exec('BEGIN IMMEDIATE')
    try {
      remove.run(topicId, at, at + PAGE)
      for (const [j, row] of rows.entries()) {
        const date = time(row?.time)
        if (!named(row, topicId) || !date) continue
        put.run(topicId, at + j, row.id, row.userId, row.floor, date)
        indexed++
      }
      scan.run(topicId, at, rows.length, new Date().toISOString())
      db.exec('COMMIT')
    } catch (err) { db.exec('ROLLBACK'); throw err }
    fetchedPages++
    if (rows.length < PAGE) return { topicId, fetchedPages, indexed, nextFrom: null }
  }
  return { topicId, fetchedPages, indexed, nextFrom: at }
}

export function findAuthor(db, { uid, from = 0, size = 20 }) {
  id(uid, 'UID')
  offset(from)
  integer(size, safeId, 'size', 50)
  const data = db.prepare(`SELECT topic_id AS topicId, source_offset AS sourceOffset,
    post_id AS postId, uid, floor, time FROM floors WHERE uid=?
    ORDER BY time DESC, topic_id DESC, source_offset DESC LIMIT ? OFFSET ?`).all(uid, size + 1, from)
  const coverage = db.prepare('SELECT count(DISTINCT topic_id) AS topics, count(*) AS pages FROM scans').get()
  return {
    scope: 'indexed_pages_only', coverage, nextFrom: data.length > size ? from + size : null,
    posts: data.slice(0,size).map(r => ({ ...r, url: floorLink(r.topicId, r.floor) }))
  }
}

export async function readMatch(db, api, { uid, topicId, postId }, { signal,
    pause = () => wait(2500, undefined, { signal }) } = {}) {
  id(uid, 'UID')
  id(topicId, 'topicId')
  id(postId, 'postId')
  checkOwner(db, await accountFor(api))
  const row = db.prepare('SELECT source_offset AS at FROM floors WHERE uid=? AND topic_id=? AND post_id=?').get(uid, topicId, postId)
  if (!row) return { matched: false, reason: 'not_indexed' }
  const from = Math.floor(row.at / PAGE) * PAGE
  await pause()
  const data = shape(await api.posts(topicId, from, PAGE))
  const post = data.find(p => p?.id === postId && p.userId === uid && named(p, topicId))
  if (!post || typeof post.content !== 'string') return { matched: false, reason: 'no_longer_visible_or_moved' }
  return { matched: true, uid, topicId, postId, floor: post.floor,
    time: time(post.time), url: floorLink(topicId, post.floor), content: post.content }
}
