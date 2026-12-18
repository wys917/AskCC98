import { load, save } from './config.js'
import { vpnLogin, vpnLogout, transport } from './webvpn.js'
import { prompt } from './prompt.js'

const [command = 'status', mode] = process.argv.slice(2)
const signal = AbortSignal.timeout(120000)
try {
  const current = await load('vpn')
  if (command === 'status') {
    console.log('模式', current.mode || 'auto', '本地已有会话', !!current.cookies)
  } else if (command === 'mode' && ['auto', 'direct', 'vpn'].includes(mode)) {
    await save('vpn', { ...current, mode })
    console.log('已切换至', mode)
  } else if (command === 'login') {
    await vpnLogin(await prompt('浙大通行证账号 '), await prompt('密码 ', true), signal)
    console.log('WebVPN 登录成功，已切换至 vpn 模式。')
  } else if (command === 'logout') {
    await vpnLogout(signal)
    console.log('已清除 WebVPN 会话。')
  } else if (command === 'test') {
    const request = await transport(AbortSignal.timeout(15000))
    const r = await request('https://openid.cc98.org/.well-known/openid-configuration')
    if (!r.ok || !(await r.json()).issuer) throw new Error()
    console.log('可以访问 CC98 认证服务。')
  } else {
    console.log('node vpn.js login | logout | status | test | mode auto|direct|vpn')
  }
} catch {
  console.error('WebVPN 操作失败。请检查网络和登录状态，若需要验证码或二次确认，请使用校园网或学校 VPN。')
  process.exitCode = 1
}
