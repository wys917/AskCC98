import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openIndex, floorLink, indexTopic, findAuthor, readMatch } from './author-index.js'

const noDelay = { pause: async () => {} }
const row = (floor, extras = {}) => ({ id: 1000 + floor, userId: 42, floor, topicId: 765,
  time: '2026-07-01T11:45:00+08:00', isAnonymous: false, isDeleted: false,
  userName: 'not stored', content: 'test body not in database', ...extras })
function server(pages, uid = 7) {
  return {
    requests: [],
    async get(path) { assert.equal(path, '/me'); return { id: uid } },
    async posts(topicId, offset, size) {
      this.requests.push([topicId, offset, size])
      const page = pages[offset]
      if (page instanceof Error) throw page
      return page ?? []
    }
  }
}

test('indexes bounded pages without anonymous, deleted, or ambiguous identities or bodies', async () => {
  const db = openIndex(':memory:')
  try {
    const api = server({0: Array.from({length: 10}, (_, i) => row(i + 1)), 10:
      [row(11), row(12, {isAnonymous:true}), row(13, {isDeleted:true}), row(14, {isAnonymous:undefined}),
        row(15, {topicId:900}), row(16, {userId:0}), row(17, {time:'bad'})]})
    const res = await indexTopic(db, api, {topicId:765, pages:2}, noDelay)
    assert.deepEqual(res, {topicId:765, fetchedPages:2, indexed:11, nextFrom:null})
    const hits = findAuthor(db, {uid:42, size:2})
    assert.equal(hits.scope, 'indexed_pages_only')
    assert.equal(hits.coverage.pages, 2)
    assert.equal(hits.nextFrom, 2)
    assert.deepEqual(hits.posts.map(p=>p.url), [floorLink(765,11),floorLink(765,10)])
    assert.equal(floorLink(765,10), 'https://www.cc98.org/topic/765/1#0')
    assert.equal(floorLink(765,11), 'https://www.cc98.org/topic/765/2#1')
    assert.equal(findAuthor(db, {uid:900}).posts.length, 0)
    assert(!JSON.stringify(db.prepare('SELECT * FROM floors').all()).includes('not stored'))
    assert(!JSON.stringify(db.prepare('SELECT * FROM floors').all()).includes('test body'))
    assert.deepEqual(api.requests, [[765,0,10],[765,10,10]])
  } finally { db.close() }
})

test('read checks the same account and exact visible reply identity again', async () => {
  const db = openIndex(':memory:')
  try {
    await indexTopic(db, server({0:[row(1)]}), {topicId:765}, noDelay)
    const match = {uid:42,topicId:765,postId:1001}
    const api = server({0:[row(1, {content:'new text'})]})
    assert.equal((await readMatch(db, api, match, noDelay)).content, 'new text')
    assert.equal((await readMatch(db, server({0:[row(1, {isAnonymous:true})]}), match, noDelay)).matched, false)
    assert.equal((await readMatch(db, server({0:[row(2,{id:1001,userId:15})]}), match, noDelay)).matched, false)
    await assert.rejects(() => readMatch(db, server({},9), match, noDelay), /does not belong/)
    await indexTopic(db, server({0:[row(1, {isDeleted:true})]}), {topicId:765}, noDelay)
    assert.equal(findAuthor(db, {uid:42}).posts.length, 0)
  } finally { db.close() }
})

test('refuses excess pages and stops instead of retrying rate limits', async () => {
  const db = openIndex(':memory:')
  try {
    const api = server({0:new Error('429')})
    await assert.rejects(() => indexTopic(db, api,{topicId:765,pages:4},noDelay), /invalid pages/)
    await assert.rejects(() => indexTopic(db, api,{topicId:765,pages:3},noDelay), /429/)
    assert.deepEqual(api.requests, [[765,0,10]])
    assert.equal(findAuthor(db, {uid:42}).coverage.pages,0)
  } finally { db.close() }
})

test('offline CLI lookup works without credentials and storage refuses insecure files', async () => {
  const root = mkdtempSync(join(tmpdir(),'askcc98-author-'))
  try {
    const path = join(root,'askcc98','author-index','floors.sqlite')
    const db = openIndex(path)
    try { await indexTopic(db, server({0:[row(1)]}),{topicId:765},noDelay) } finally { db.close() }
    const r = spawnSync(process.execPath,['author-index-cli.js','find','42'], {
      encoding:'utf8',env:{PATH:process.env.PATH,XDG_CONFIG_HOME:root}
    })
    assert.equal(r.status,0,r.stderr)
    assert.equal(JSON.parse(r.stdout).posts[0].postId,1001)
    writeFileSync(path+'.bad','')
    chmodSync(path+'.bad',0o644)
    assert.throws(() => openIndex(path+'.bad'), /private regular file/)
  } finally { rmSync(root,{recursive:true,force:true}) }
})
