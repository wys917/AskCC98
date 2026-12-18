// Test subprocess only. All storage and network access is isolated.
import { save } from '../config.js'
if (!process.env.XDG_CONFIG_HOME?.includes('askcc98-test-')) throw new Error('Missing test directory')
const mode = process.env.TEST_MODE
if (!['auto', 'missing'].includes(mode)) {
  await save('accounts', { accounts: [{
    username: 'demo', account: 'demo', access: 'fixture',
    refresh: mode === 'refresh' ? 'old-refresh' : undefined
  }] })
}
if (mode === 'vpn') await save('vpn', { mode: 'vpn', cookies: { gateway: 'fixture' } })

const topics = [
  { id: 1, title: '自习', replyCount: 0 },
  { id: 2, title: '紫金港自习教室', replyCount: 5, userName: 'private-name' }
]
let logins = 0
let lastSearch = 0
globalThis.fetch = async (url, init) => {
  if (mode === 'auto' || mode === 'expired' || mode === 'refresh') {
    if (url === 'https://openid.cc98.org/connect/token') {
      const valid = mode === 'refresh'
        ? init.body.get('grant_type') === 'refresh_token' && init.body.get('refresh_token') === 'old-refresh'
        : init.body.get('username') === 'demo' && init.body.get('password') === 'test #$ only'
      if (++logins > 1 || !valid) return new Response(null, { status: 400 })
      return Response.json({ access_token: 'new-token' })
    }
    if (init.headers.get('authorization') !== 'Bearer new-token') return new Response(null, { status: 401 })
  }
  const target = new URL(url)
  if (target.origin === 'https://file.cc98.org') {
    if (new Headers(init.headers).has('authorization') || new Headers(init.headers).has('cookie')) throw new Error('credentials leaked')
    if (target.pathname === '/test.png') {
      return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xl30AAAAASUVORK5CYII=', 'base64'),
        { headers: { 'Content-Type': 'image/png' } })
    }
    throw new Error('Unexpected file')
  }
  let pathname = target.pathname
  if (mode === 'vpn') {
    if (target.origin !== 'https://webvpn.zju.edu.cn' || init.headers.get('cookie') !== 'gateway=fixture' ||
        !pathname.startsWith('/https/') || init.redirect !== 'manual') throw new Error('wrong route')
    pathname = pathname.replace(/^\/https\/[a-f0-9]+/, '')
  } else if (target.origin !== 'https://api.cc98.org') throw new Error('wrong host')
  if (pathname === '/me') return Response.json({ id: 9, name: 'demo', email: 'test@example.invalid' })
  if (pathname === '/config/index') return Response.json({ hotTopic: topics })
  if (pathname === '/topic/hot-weekly') return Response.json(topics)
  if (pathname === '/topic/new') return Response.json(topics.slice(0, Number(target.searchParams.get('size'))))
  if (pathname === '/Board/all') return Response.json([{ name: '学习', boards: [{ id: 68, name: '学习天地' }] }])
  if (pathname === '/board/68/topic' || pathname === '/topic/best/board/68') return Response.json(topics)
  if (pathname === '/user/name/demo') return Response.json({ id: 9, name: 'demo', email: 'test@example.invalid' })
  if (pathname === '/user/9/recent-topic') return Response.json(topics)
  if (pathname === '/topic/search') {
    const now = Date.now()
    if (now - lastSearch < 2000) return new Response(null, { status: 429 })
    const first = !lastSearch
    lastSearch = now
    if (mode === 'cooldown' && first) return new Response('last_search_in_1_seconds', { status: 403 })
    if (mode === 'slow') return new Promise((resolve, reject) =>
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }))
    const keyword = target.searchParams.get('keyword')
    return Response.json(keyword === '自习' ? topics : topics.slice(1))
  }
  if (pathname === '/topic/2') return Response.json(topics[1])
  if (pathname === '/Topic/1/post') return new Response('private-error', { status: 403 })
  if (pathname === '/Topic/2/post') {
    const start = Number(target.searchParams.get('from'))
    const posts = Array.from({ length: 6 }, (_, i) => ({
      floor: i + 1, isDeleted: i === 1, userName: 'private-name',
      content: i === 1 ? 'deleted-text' : '[b]第' + (i + 1) + '楼[/b]' + (i ? '' : '甲'.repeat(3000) + (mode === 'browse' ? '[img]http://file.cc98.org/test.png[/img][upload=pdf]https://example.com/test.pdf[/upload]' : ''))
    }))
    return Response.json(posts.slice(start, start + Number(target.searchParams.get('size'))))
  }
  throw new Error('Unexpected request')
}
