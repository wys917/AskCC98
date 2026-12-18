// Native CC98 login protocol adapted from CC98-CLI (MIT).
import { credentials, load, save, oauth } from './config.js'
import { transport } from './webvpn.js'

const endpoint = 'https://openid.cc98.org/connect/token'
const api = 'https://api.cc98.org'

async function grant(request, params) {
  const { client_id, client_secret } = await oauth()
  const response = await request(endpoint, {
    method: 'POST',
    body: new URLSearchParams({ client_id, client_secret, scope: 'cc98-api openid offline_access', ...params })
  })
  if (response.status === 429) throw new Error('429')
  if (!response.ok) {
    if (params.grant_type === 'refresh_token' && [400, 401].includes(response.status)) return null
    throw new Error('login failed')
  }
  const data = await response.json()
  if (typeof data.access_token !== 'string' || !data.access_token) throw new Error('login failed')
  return { access: data.access_token, refresh: data.refresh_token || params.refresh_token }
}

async function persist(record) {
  const { accounts = [] } = await load('accounts')
  const others = accounts.filter(item => item.account !== record.account)
  await save('accounts', { accounts: [record, ...others] })
}

export async function signIn(config, request = null) {
  if (!config.username || !config.password) throw new Error('not logged in')
  request ??= await transport(AbortSignal.timeout(30000))
  const token = await grant(request, {
    grant_type: 'password', username: config.username, password: config.password
  })
  const record = { ...token, username: config.username, account: config.account || config.username }
  await persist(record)
  return record
}

export async function authorized(signal) {
  const config = await credentials()
  const request = await transport(signal)
  const { accounts = [] } = await load('accounts')
  let record = accounts.find(item => (!config.account || item.account === config.account) &&
    (!config.username || item.username === config.username))
  const allowRenew = Boolean(record)
  if (!record) record = await signIn(config, request)

  let renewed = false
  const getJson = async path => {
    const destination = new URL(path, api)
    if (destination.origin !== api || destination.username || destination.password) throw new Error('invalid destination')
    const get = () => request(destination.href, {
      headers: new Headers({ authorization: 'Bearer ' + record.access })
    })
    let response = await get()
    if (response.status === 401 && allowRenew && !renewed) {
      renewed = true
      await response.body?.cancel()
      const token = record.refresh && await grant(request, {
        grant_type: 'refresh_token', refresh_token: record.refresh
      })
      if (token) {
        record = { ...record, ...token }
        await persist(record)
      } else {
        record = await signIn({ ...config, account: record.account }, request)
      }
      response = await get()
    }
    if (!response.ok) {
      if (response.status === 403 && /last_search_in_\d+_seconds/i.test(await response.text())) {
        throw new Error('search cooldown')
      }
      throw new Error(String(response.status))
    }
    return response.json()
  }
  getJson.route = request.route
  return getJson
}
