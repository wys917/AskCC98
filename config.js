import { parseEnv } from 'node:util'
import { readFile, mkdir, rename, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'

export const directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'askcc98')

async function optional(path) {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

async function settings() {
  const config = parseEnv(await optional(new URL('./.env', import.meta.url)))
  return key => process.env[key] ?? config[key]
}

export async function oauth() {
  const value = await settings()
  const id = value('CC98_CLIENT_ID')
  const secret = value('CC98_CLIENT_SECRET')
  const local = id || secret ? { client_id: id, client_secret: secret } : await load('oauth')
  if (!local.client_id || !local.client_secret) throw new Error('missing oauth')
  return local
}

export async function credentials() {
  const value = await settings()
  const username = value('CC98_USERNAME')?.trim()
  const password = value('CC98_PASSWORD')
  if (password && !username) throw new Error('missing username')
  return { username, password, account: value('CC98_ACCOUNT')?.trim() }
}

export async function load(name) {
  return JSON.parse((await optional(join(directory, name + '.json'))) || '{}')
}

export async function save(name, data) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, name + '.json')
  const tmp = file + '.' + randomUUID()
  try {
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true })
  }
}

export async function clear(name) {
  await rm(join(directory, name + '.json'), { force: true })
}
