import { parseArgs } from 'node:util'
import { credentials, clear } from './config.js'
import { signIn } from './auth.js'
import { message } from './forum.js'
import { prompt } from './prompt.js'

try {
  const { values } = parseArgs({ options: {
    username: { type: 'string', short: 'u' }, account: { type: 'string', short: 'a' },
    'password-stdin': { type: 'boolean' }, logout: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
  } })
  if (values.help) {
    console.log('node login.js [-u username] [-a alias] [--password-stdin] | --logout')
  } else if (values.logout) {
    await clear('accounts')
    console.log('已清除 AskCC98 的所有本地论坛令牌。若 .env 仍有密码，下次查询会自动登录。')
  } else {
    const config = await credentials()
    const username = (values.username || config.username || await prompt('CC98 用户名 ')).trim()
    let password = username === config.username ? config.password : undefined
    if (values['password-stdin']) {
      let input = ''
      process.stdin.setEncoding('utf8')
      for await (const chunk of process.stdin) input += chunk
      password = input.replace(/\r?\n$/, '')
    }
    await signIn({ username, password: password || await prompt('CC98 密码 ', true),
      account: values.account || config.account })
    console.log('CC98 登录成功。')
  }
} catch (error) {
  console.error(error.code?.startsWith('ERR_PARSE_ARGS') ? '用法见 node login.js --help' : message(error))
  process.exitCode = 1
}
