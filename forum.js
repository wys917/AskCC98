import { setTimeout as wait } from 'node:timers/promises'
import { authorized } from './auth.js'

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
    search: (keyword, from = 0) => search(get, '/topic/search?' +
      new URLSearchParams({ keyword, from, size: 15 }), signal),
    topic: id => get('/topic/' + id),
    posts: (id, from = 0, size = 10) => get('/Topic/' + id + '/post?' + new URLSearchParams({ from, size }))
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
  if (/404/.test(reason)) return '主题不存在或已删除。'
  if (/429/.test(reason)) return '请求过于频繁，请稍后再试。'
  if (/timeout|timed out|abort/i.test(reason)) return '请求超时或已取消。'
  return '读取 CC98 失败，请检查校园网、VPN 和论坛服务。'
}
