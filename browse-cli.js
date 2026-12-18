import { invoke, tools, validate, message } from './tools.js'

const [name, json = '{}', ...rest] = process.argv.slice(2)
const tool = tools.find(item => item.name === 'cc98_' + name)
let args
try { args = JSON.parse(json) } catch {}
const input = tool && !rest.length && validate(tool.inputSchema, args ?? null)
if (!input) {
  console.error('用法：node browse-cli.js <工具名（不含 cc98_）> \'{"参数": "值"}\'')
  console.error('可用：' + tools.map(item => item.name.slice(5)).join('、'))
  process.exitCode = 2
} else {
  try {
    const result = await invoke(tool, input, AbortSignal.timeout(40000))
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(message(error))
    process.exitCode = 1
  }
}
