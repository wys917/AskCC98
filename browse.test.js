import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boardTopics, getUser, hotTopics, listBoards, newTopics, searchBoard } from './browse.js'

const raw = {
  id: 234, title: '操作系统 OS 经验', boardId: 3, boardName: '学习天地',
  isAnonymous: true, userName: 'must-not-leak', userId: 999,
  replyCount: 3, hitCount: 30, likeCount: 2, time: '2026-01-10', lastPostTime: '2026-01-12',
  privacyField: 'must-not-leak'
}

function mock(answers) {
  const paths = []
  return {
    paths,
    async get(path) {
      paths.push(path)
      assert.ok(Object.hasOwn(answers, path), 'unexpected request: ' + path)
      const answer = answers[path]
      if (answer instanceof Error) throw answer
      return answer
    }
  }
}

test('today unwraps index.hotTopic, weekly uses distinct array endpoint', async () => {
  const client = mock({
    '/config/index': { hotTopic: [raw], otherForumConfiguration: 'omit' },
    '/topic/hot-weekly': [{ ...raw, isAnonymous: false, userName: '论坛昵称' }]
  })
  const today = await hotTopics(client)
  assert.deepEqual(today, {
    range: 'today',
    hotTopics: [{
      id: 234, title: raw.title, boardId: 3, boardName: '学习天地', author: '(匿名)',
      replyCount: 3, hitCount: 30, likeCount: 2, createTime: raw.time,
      lastPostTime: raw.lastPostTime, url: 'https://www.cc98.org/topic/234'
    }]
  })
  assert.equal((await hotTopics(client, { range: 'weekly' })).hotTopics[0].author, '论坛昵称')
  await assert.rejects(hotTopics(client, { range: '../me' }), /invalid range/)
  assert.deepEqual(client.paths, ['/config/index', '/topic/hot-weekly'])
})

test('new topics are bounded; pagination follows the raw page, not visible matches', async () => {
  const client = mock({
    '/topic/new?from=4&size=2': [raw, { id: 235, isDeleted: true }],
    '/topic/new?from=6&size=2': []
  })
  const first = await newTopics(client, { from: 4, size: 2 })
  assert.equal(first.count, 1)
  assert.equal(first.examined, 2)
  assert.equal(first.nextFrom, 6)
  assert.equal((await newTopics(client, { from: 6, size: 2 })).nextFrom, null)
  await assert.rejects(newTopics(client, { size: 21 }), /invalid size/)
  await assert.rejects(newTopics(client, { from: -1 }), /invalid from/)
  assert.equal(client.paths.length, 2)
})

test('boards preserve area groups and do not return private/unneeded fields', async () => {
  const client = mock({ '/Board/all': [{
    name: '知识交流', boards: [{ id: 3, name: '学习天地', description: '一'.repeat(62), todayCount: 9, extra: 1 }]
  }] })
  assert.deepEqual(await listBoards(client), [{
    area: '知识交流', boards: [{ id: 3, name: '学习天地', description: '一'.repeat(50), todayCount: 9 }]
  }])
  assert.deepEqual(client.paths, ['/Board/all'])
})

test('board best path and board-scoped search use precisely one list page', async () => {
  const client = mock({
    '/topic/best/board/3?from=0&size=20': [raw],
    '/board/3/topic?from=20&size=2': [raw, { ...raw, id: 235, title: 'other topic' }]
  })
  assert.equal((await boardTopics(client, { boardId: 3, best: true })).topics.length, 1)
  const result = await searchBoard(client, { boardId: 3, from: 20, size: 2, keyword: ' os ' })
  assert.equal(result.scope, 'single_board_page_title_filter')
  assert.equal(result.count, 1)
  assert.equal(result.examined, 2)
  assert.equal(result.nextFrom, 22)
  assert.equal(result.topics[0].id, 234)
  await assert.rejects(searchBoard(client, { boardId: 3, keyword: ' ' }), /invalid keyword/)
  await assert.rejects(boardTopics(client, { boardId: 0 }), /invalid boardId/)
  await assert.rejects(boardTopics(client, { boardId: 3, best: 'true' }), /invalid best/)
  assert.deepEqual(client.paths, ['/topic/best/board/3?from=0&size=20', '/board/3/topic?from=20&size=2'])
})

test('user lookups URL encode exact names, minimize fields, and prefer explicit ID', async () => {
  const profile = {
    id: 42, name: '名字/问号?', introduction: '公开简介', postCount: 2, fanCount: 3,
    email: 'secret', registerTime: 'unused', lastLogOnTime: 'private activity', permission: 'not public'
  }
  const namePath = '/user/name/' + encodeURIComponent(profile.name)
  const recentPath = '/user/42/recent-topic?userid=42&from=0&size=10'
  const client = mock({ [namePath]: profile, '/user/42': profile, [recentPath]: [raw] })
  const found = await getUser(client, { name: profile.name })
  assert.deepEqual(found.user, { id: 42, name: profile.name, introduction: '公开简介', postCount: 2, fanCount: 3 })
  assert.equal(found.recentTopics[0].author, '(匿名)')
  await getUser(client, { userId: 42, name: 'ignored' })
  assert.deepEqual(client.paths, [namePath, recentPath, '/user/42', recentPath])
})

test('403 and 429 from any read propagate; only recent-topic 404 is soft', async () => {
  const denied = new Error('403')
  const rate = new Error('429')
  const missing = new Error('404')
  const recentPath = '/user/42/recent-topic?userid=42&from=0&size=10'
  const client = mock({ '/config/index': denied, '/user/42': { id: 42, name: 'user' }, [recentPath]: rate })
  await assert.rejects(hotTopics(client), error => error === denied)
  await assert.rejects(getUser(client, { userId: 42 }), error => error === rate)
  await assert.rejects(getUser(mock({ '/user/42': missing }), { userId: 42 }), error => error === missing)
  const result = await getUser(mock({ '/user/42': { id: 42, name: 'user' }, [recentPath]: missing }), { userId: 42 })
  assert.deepEqual(result.recentTopics, [])
  assert.equal(result.recentTopicsUnavailable, true)
})

test('invalid response shapes fail explicitly and do not silently switch endpoints', async () => {
  const client = mock({ '/config/index': { hotTopic: { id: 5 } }, '/user/42': { id: 41 } })
  await assert.rejects(hotTopics(client), /invalid topics response/)
  await assert.rejects(getUser(client, { userId: 42 }), /unexpected user/)
  assert.deepEqual(client.paths, ['/config/index', '/user/42'])
})
