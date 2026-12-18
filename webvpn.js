// WebVPN protocol adapted from CC98-CLI (MIT). See THIRD_PARTY_NOTICES.md.
import { createCipheriv } from 'node:crypto'
import { load, save } from './config.js'

const gateway = 'https://webvpn.zju.edu.cn'
const hosts = new Set(['https://openid.cc98.org', 'https://api.cc98.org'])

// Public wire-format constants used by the WebVPN client.
function encode(prefix, value) {
  const bytes = Buffer.from(prefix)
  const cipher = createCipheriv('aes-128-cfb', bytes, bytes)
  return Buffer.concat([bytes, cipher.update(value, 'utf8'), cipher.final()]).toString('hex')
}

async function gatewayFetch(path, cookies, options) {
  const headers = new Headers(options.headers)
  headers.set('referer', gateway + '/')
  const jar = new Map(Object.entries(cookies))
  if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => k + '=' + v).join('; '))
  const response = await fetch(gateway + path, { ...options, headers, redirect: 'manual' })
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(';', 1)[0]
    const i = pair.indexOf('=')
    if (i < 1) continue
    const key = pair.slice(0, i)
    const value = pair.slice(i + 1)
    if (value) jar.set(key, value)
    else jar.delete(key)
  }
  return { response, cookies: Object.fromEntries(jar) }
}

export async function vpnLogin(username, password, signal) {
  if (!username || !password) throw new Error('vpn login')
  const page = await gatewayFetch('/login', {}, { signal })
  const html = await page.response.text()
  const csrf = html.match(/name="_csrf"[^>]*value="([^"]+)"/)?.[1]
  if (!csrf) throw new Error('vpn login')
  const body = new URLSearchParams({
    _csrf: csrf, auth_type: 'local', username, password: encode('wrdvpnisawesome!', password),
    captcha_id: html.match(/name="captcha_id"[^>]*value="([^"]+)"/)?.[1] || '',
    captcha: '', sms_code: '', needCaptcha: 'false'
  })
  const { response, cookies } = await gatewayFetch('/do-login', page.cookies, { body, method: 'POST', signal })
  const result = await response.json()
  if (!result.success || !Object.keys(cookies).length) throw new Error('vpn login')
  await save('vpn', { mode: 'vpn', cookies })
}

export async function vpnLogout(signal) {
  const { mode, cookies } = await load('vpn')
  await save('vpn', { mode: mode === 'vpn' ? 'auto' : mode })
  if (cookies) await gatewayFetch('/logout', cookies, { signal })
}

export async function transport(signal, { media = false } = {}) {
  const config = await load('vpn')
  let useVpn = config.mode === 'vpn'
  const request = async (address, options = {}) => {
    const url = new URL(address)
    if (!(media ? url.origin === 'https://file.cc98.org' : hosts.has(url.origin)) || url.username || url.password) throw new Error('invalid destination')
    signal.throwIfAborted()
    if (!useVpn) {
      const fallback = config.mode !== 'direct' && config.cookies
      const timer = fallback ? AbortSignal.any([signal, AbortSignal.timeout(7000)]) : signal
      try {
        return await fetch(address, { ...options, signal: timer, redirect: media ? 'manual' : 'error' })
      } catch (error) {
        if (!fallback || signal.aborted) throw error
        useVpn = true
      }
    }
    if (!config.cookies) throw new Error('vpn login')
    const path = '/https/' + encode('wrdvpnisthebest!', url.hostname) + url.pathname + url.search
    const { response, cookies } = await gatewayFetch(path, config.cookies, { ...options, signal })
    if (response.status >= 300 && response.status < 400 || response.headers.get('content-type')?.includes('text/html')) {
      throw new Error('vpn login')
    }
    if (JSON.stringify(cookies) !== JSON.stringify(config.cookies)) {
      config.cookies = cookies
      await save('vpn', config)
    }
    return response
  }
  request.route = () => useVpn ? 'vpn' : 'direct'
  return request
}
