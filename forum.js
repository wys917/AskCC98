import { setTimeout as wait } from 'node:timers/promises'
import { authorized } from './auth.js'
import { credentials, load } from './config.js'

// The forum applies a per-account search cooldown, including across tool calls.
let nextSearch = 0
let pending = Promise.resolve()
function search(get, path, signal) {
  const task = pending.then(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      await wait(Math.max(0, nextSearch - Date.now()), undefined, { signal })
      try {
        return await get(path)
      } catch (error) {
        if (error.message !== 'search cooldown') throw error
      } finally {
        nextSearch = Date.now() + 2100
      }
    }
    throw new Error('429')
  })
  pending = task.catch(() => {})
  return task
}

export async function connect(signal = AbortSignal.timeout(40000)) {
  const get = await authorized(signal)
  return {
    get, route: get.route,
    search: (keyword, from = 0) => search(get, '/topic/search?' +
      new URLSearchParams({ keyword, from, size: 15 }), signal),
    topic: id => get('/topic/' + id),
    posts: (id, from = 0, size = 10) => get('/Topic/' + id + '/post?' + new URLSearchParams({ from, size }))
  }
}

export async function status({ probe = true } = {}, signal = AbortSignal.timeout(15000)) {
  const config = await credentials()
  const { accounts = [] } = await load('accounts')
  const vpn = await load('vpn')
  const auth = accounts.some(item => Boolean(item.access) &&
    (!config.account || item.account === config.account) && (!config.username || item.username === config.username))
  const local = {
    configuredMode: vpn.mode || 'auto',
    vpnSessionSaved: Boolean(vpn.cookies && Object.keys(vpn.cookies).length),
    forumSessionSaved: auth
  }
  if (!probe) return { ...local, checked: false }
  let client
  try {
    client = await connect(signal)
    const profile = await client.get('/me')
    if (!profile || !Number.isSafeInteger(profile.id) || profile.id < 1) throw new Error('invalid profile response')
    return { ...local, checked: true, authenticated: true, reachable: true,
      activeRoute: client.route(), forumSessionSaved: true }
  } catch (error) {
    signal.throwIfAborted()
    const reason = String(error?.message)
    const authFailed = /(?:401|403|login failed)/.test(reason)
    return { ...local, checked: true, authenticated: false,
      reachable: authFailed || /429/.test(reason) || client && /404|5\d\d/.test(reason) ? true : null,
      activeRoute: client?.route(),
      state: /429/.test(reason) ? 'rate_limited' : authFailed ? 'authentication_failed' :
        /vpn login/.test(reason) ? 'vpn_login_required' :
        /not logged in|missing oauth|missing username/.test(reason) ? 'configuration_required' : 'unavailable',
      message: message(error)
    }
  }
}

export function message(error) {
  const reason = String(error?.message)
  if (/missing oauth/.test(reason)) return '请配置获授权的 CC98_CLIENT_ID 和 CC98_CLIENT_SECRET。'
  if (/terminal required/.test(reason)) return '请在交互式终端中登录，或配置 .env。'
  if (/vpn login/.test(reason)) return '请运行 node vpn.js login，或使用校内网络。'
  if (/missing username/.test(reason)) return '请在 .env 中填写 CC98_USERNAME。'
  if (/login failed/.test(reason)) return 'CC98 登录失败，请检查论坛账号、密码和校园网连接。'
  if (/not logged in|account not found|401/.test(reason)) return '请在 AskCC98 目录运行 node login.js 或 npm run login 登录 CC98。'
  if (/403/.test(reason)) return '当前账号无权访问该内容。'
  if (/404/.test(reason)) return '找不到对应的 CC98 帖子、版面、用户或文件。'
  if (/429/.test(reason)) return '请求过于频繁，请稍后再试。'
  if (/invalid attachment|invalid file|attachment URL|CC98 file|invalid filename|unsafe filename/i.test(reason)) return '请使用 CC98 帖子中的文件链接和不含路径的有效文件名。'
  if (/too large|size limit|exceeds/i.test(reason)) return '图片或附件超过允许大小。可在原帖查看。'
  if (/unsupported|invalid (raster|image|file content)|mime|signature/i.test(reason)) return '该附件格式不受支持，或返回的数据不是所声明的文件。'
  if (/invalid destination/.test(reason)) return '请求目标不是允许的 CC98 服务地址。'
  if (/timeout|timed out|abort/i.test(reason)) return '请求超时或已取消。'
  return '读取 CC98 失败，请检查校园网、VPN 和论坛服务。'
}
