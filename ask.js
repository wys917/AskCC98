import { connect, message } from './forum.js'
import { researchInput, validate } from './inputs.js'
import { research } from './research.js'

const input = validate(researchInput, { keywords: process.argv.slice(2) })
if (!input) {
  console.error('用法 npm run ask -- "关键词1" "关键词2"（1–3 个，每个最多 60 字）')
  process.exitCode = 2
} else {
  try {
    const api = await connect(AbortSignal.timeout(40000))
    console.log(JSON.stringify(await research(api, input), null, 2))
  } catch (error) {
    console.error(message(error))
    process.exitCode = 1
  }
}
