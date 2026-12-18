import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'

export async function prompt(label, secret = false) {
  if (!process.stdin.isTTY) throw new Error('terminal required')
  const output = secret ? new Writable({ write(chunk, enc, done) { done() } }) : process.stderr
  const rl = createInterface({ input: process.stdin, output, terminal: true })
  try {
    process.stderr.write(label)
    return await rl.question('')
  } finally {
    rl.close()
    if (secret) process.stderr.write('\n')
  }
}
