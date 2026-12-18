import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, copyFile, writeFile, readFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { research } from './research.js'
import { researchInput, readInput, validate } from './inputs.js'

async function setup(t, mode) {
  const dir = await mkdtemp(join(tmpdir(), 'askcc98-test-'))
  await mkdir(join(dir, 'fixtures'))
  for (const file of ['server.js', 'forum.js', 'research.js', 'auth.js', 'package.json',
    'inputs.js', 'config.js', 'webvpn.js', 'tools.js', 'browse.js', 'media.js', 'fixtures/forum.js']) {
    await copyFile(file, join(dir, file))
  }
  if (mode === 'auto' || mode === 'expired') {
    await writeFile(join(dir, '.env'), "CC98_USERNAME=demo\nCC98_PASSWORD='test #$ only'\n")
  }
  const child = spawn(process.execPath, ['--import', './fixtures/forum.js', 'server.js'], {
    cwd: dir, env: { XDG_CONFIG_HOME: dir, TEST_MODE: String(mode), CC98_CLIENT_ID: 'fixture', CC98_CLIENT_SECRET: 'mock' },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  const closed = once(child, 'close')
  t.after(async () => {
    child.kill()
    await closed
    await rm(dir, { recursive: true, force: true })
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  function send(msg) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  }
  async function request(method, params = {}) {
    send({ method, params, id: ++id })
    const line = await lines.next()
    assert.ok(!line.done)
    const response = JSON.parse(line.value)
    assert.equal(response.id, id)
    assert.equal(response.jsonrpc, '2.0')
    return response
  }
  const init = await request('initialize', { protocolVersion: '2025-06-18' })
  assert.equal(init.result.protocolVersion, '2025-06-18')
  send({ method: 'notifications/initialized' })
  return {
    dir, send, request,
    listTools: async () => (await request('tools/list')).result,
    callTool: async params => (await request('tools/call', params)).result
  }
}

test('stdio MCP → HTTP → simulated CC98 search, partial failure and continuation', async t => {
  const client = await setup(t, true)
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(x => x.name).sort(), [
    'cc98_board_search', 'cc98_board_topics', 'cc98_download', 'cc98_get_image', 'cc98_get_user',
    'cc98_hot_topics', 'cc98_list_boards', 'cc98_new_topics', 'cc98_read', 'cc98_research', 'cc98_status'
  ])
  assert.ok(tools.every(x => x.annotations.readOnlyHint === (x.name !== 'cc98_download')))
  async function call(name, args) {
    const result = await client.callTool({ name, arguments: args })
    const text = result.content[0].text
    assert.ok(!result.isError, text)
    assert.doesNotMatch(text, /private-|deleted-text|\[b\]/)
    return JSON.parse(text)
  }
  const { topics, warnings } = await call('cc98_research', { keywords: ['自习', '紫金港'] })
  assert.deepEqual(topics.map(t => t.id), [2, 1])
  assert.equal(warnings.length, 1)
  assert.equal(topics[0].posts[0].nextCharFrom, 800)
  assert.equal(topics[0].nextFrom, 5)
  const last = await call('cc98_read', { topicId: 2, from: 5 })
  assert.equal(last.posts[0].text, '第6楼')
  assert.equal(last.nextFrom, null)
  const tail = await call('cc98_read', { topicId: 2, size: 1, charFrom: 800 })
  assert.equal(tail.posts[0].text, '甲'.repeat(2203))
  const invalid = await client.callTool({ name: 'cc98_read', arguments: { topicId: -1 } })
  assert.equal(invalid.isError, true)
})

test('missing login is actionable without a network call', async t => {
  const client = await setup(t, 'missing')
  const result = await client.callTool({ name: 'cc98_research', arguments: { keywords: ['测试'] } })
  assert.equal(result.isError, true)
  assert.match(result.content[0].text, /npm run login/)
})

test('empty search, keyword deduplication and rate limiting', async () => {
  const input = validate(researchInput, { keywords: ['ZJU', 'zju', '浙江大学'] })
  const calls = []
  const data = await research({ search: async k => { calls.push(k); return [] } }, input)
  assert.deepEqual(data.topics, [])
  assert.deepEqual(calls, ['zju', '浙江大学'])
  await assert.rejects(research({ search: async () => { throw new Error('429') } }, input), /429/)
})

for (const mode of ['auto', 'expired', 'refresh', 'vpn']) {
  test('authentication and cached token reuse: ' + mode, async t => {
    const client = await setup(t, mode)
    for (let i = 0; i < 2; i++) {
      const result = await client.callTool({ name: 'cc98_read', arguments: { topicId: 2 } })
      const text = result.content[0].text
      assert.ok(!result.isError, text)
      assert.equal(JSON.parse(text).id, 2)
      assert.doesNotMatch(text, /new-token|test #/)
    }
  })
}

test('distinguish search cooldown from access denied', { timeout: 12000 }, async t => {
  const client = await setup(t, 'cooldown')
  const result = await client.callTool({ name: 'cc98_research', arguments: { keywords: ['紫金港'] } })
  assert.equal(result.isError, false)
  assert.equal(JSON.parse(result.content[0].text).topics[0].id, 2)
})

test('reject unknown tools and malformed arguments', async t => {
  const client = await setup(t, 'missing')
  assert.equal((await client.request('tools/call', { name: 'post' })).error.code, -32602)
  assert.equal((await client.request('resources/list')).error.code, -32601)
  for (const args of [{ topicId: 1, from: null }, { topicId: 2, size: 11 }, { topicId: 1.5 }, { topicId: 1, url: 'x' }]) {
    assert.equal(validate(readInput, args), null)
  }
  assert.equal(validate(researchInput, { keywords: [' '] }), null)
})

test('login persists tokens without account password', async t => {
  const client = await setup(t, 'auto')
  await client.callTool({ name: 'cc98_read', arguments: { topicId: 2 } })
  const data = await readFile(join(client.dir, 'askcc98', 'accounts.json'), 'utf8')
  assert.doesNotMatch(data, /password|test #/i)
  assert.equal(JSON.parse(data).accounts[0].username, 'demo')
})

test('cancel a search without blocking subsequent calls', { timeout: 5000 }, async t => {
  const client = await setup(t, 'slow')
  client.send({ method: 'tools/call', id: 'slow', params: { name: 'cc98_research', arguments: { keywords: ['校园'] } } })
  client.send({ method: 'notifications/cancelled', params: { requestId: 'slow' } })
  const result = await client.callTool({ name: 'cc98_read', arguments: { topicId: 2 } })
  assert.equal(result.isError, false)
})

test('WebVPN login keeps only the session and forbids cross-origin requests', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'askcc98-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { vpnLogin, transport, vpnLogout } from './webvpn.js'
    import { load } from './config.js'
    import assert from 'node:assert/strict'
    const signal = AbortSignal.timeout(2000)
    globalThis.fetch = async (url, init) => {
      assert.equal(new URL(url).origin, 'https://webvpn.zju.edu.cn')
      assert.equal(init.redirect, 'manual')
      if (url.endsWith('/login')) return new Response('<input name="_csrf" value="demo">')
      if (url.endsWith('/do-login')) {
        assert.equal(init.body.get('_csrf'), 'demo')
        assert.notEqual(init.body.get('password'), 'test-pass')
        return Response.json({ success: true }, { headers: { 'Set-Cookie': 'session=test; Secure' } })
      }
      if (url.endsWith('/logout')) return new Response()
      throw new Error('unexpected network')
    }
    await vpnLogin('demo', 'test-pass', signal)
    assert.deepEqual(await load('vpn'), { mode: 'vpn', cookies: {session:'test'} })
    const request = await transport(signal)
    await assert.rejects(request('https://example.com/'), /destination/)
    await vpnLogout(signal)
    assert.deepEqual(await load('vpn'), { mode: 'auto' })
  `], { env: { XDG_CONFIG_HOME: dir }, stdio: 'inherit' })
  assert.equal((await once(child, 'close'))[0], 0)
})

test('stdio browse tools, status, and image preserve the expected result types', async t => {
  const c = await setup(t, 'browse')
  async function json(name, args) {
    const res = await c.callTool({ name, arguments: args })
    assert.equal(res.isError, false, res.content[0].text)
    return JSON.parse(res.content[0].text)
  }
  assert.equal((await json('cc98_status', { probe: false })).checked, false)
  const status = await json('cc98_status', {})
  assert.equal(status.authenticated, true)
  assert.equal(status.activeRoute, 'direct')
  assert.doesNotMatch(JSON.stringify(status), /fixture|"username"|"name"/)
  assert.equal((await json('cc98_new_topics', { size: 1 })).topics[0].id, 1)
  assert.equal((await json('cc98_hot_topics', { range: 'weekly' })).range, 'weekly')
  assert.equal((await json('cc98_list_boards'))[0].boards[0].id, 68)
  const found = await json('cc98_board_search', { boardId: 68, best: true, keyword: '紫金港' })
  assert.equal(found.scope, 'single_board_page_title_filter')
  assert.deepEqual(found.topics.map(t => t.id), [2])
  assert.equal((await json('cc98_get_user', { name: 'demo' })).user.id, 9)
  const post = await json('cc98_read', { topicId: 2, size: 1 })
  assert.deepEqual(post.posts[0].attachments, [{ type: 'image', url: 'https://file.cc98.org/test.png' }])
  const picture = await c.callTool({ name: 'cc98_get_image', arguments: { url: 'https://file.cc98.org/test.png' } })
  assert.equal(picture.isError, false)
  assert.equal(picture.content[0].type, 'image')
  assert.equal(picture.content[0].mimeType, 'image/png')
  assert.equal((await c.callTool({ name: 'cc98_get_user', arguments: {} })).isError, true)
})

test('status with no stored login is useful and does not expose secrets', async t => {
  const c = await setup(t, 'missing')
  const check = await c.callTool({ name: 'cc98_status', arguments: {} })
  assert.equal(check.isError, false)
  const s = JSON.parse(check.content[0].text)
  assert.equal(s.authenticated, false)
  assert.equal(s.state, 'configuration_required')
  assert.equal(s.forumSessionSaved, false)
})
