import { constants } from 'node:fs'
import { link, lstat, mkdir, open, realpath, rm } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, parse, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'

const HOST = 'file.cc98.org'
const IMAGE_LIMIT = 3 * 1024 * 1024
const DOWNLOAD_LIMIT = 64 * 1024 * 1024
const REDIRECTS = new Set([301, 302, 303, 307, 308])
const GENERIC = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/force-download'])
const PDF = 'application/pdf'
const JPG = 'image/jpeg'
const PNG = 'image/png'
const GIF = 'image/gif'
const WEBP = 'image/webp'
const DOC = 'application/msword'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLS = 'application/vnd.ms-excel'
const PPT = 'application/vnd.ms-powerpoint'
const ZIP = 'application/zip'
const GZIP = 'application/gzip'
const RAR = 'application/vnd.rar'
const SEVENZIP = 'application/x-7z-compressed'

const starts = (buffer, hex) => {
  const expected = Buffer.from(hex, 'hex')
  return buffer.subarray(0, expected.length).equals(expected)
}
const at = (buffer, offset, word) =>
  buffer.subarray(offset, offset + word.length).toString('ascii') === word
const isZIP = b => starts(b, '504b0304') || starts(b, '504b0506')
const isOLE = b => starts(b, 'd0cf11e0a1b11ae1')
const imageFormats = new Map([
  [PNG, b => starts(b, '89504e470d0a1a0a')],
  [JPG, b => starts(b, 'ffd8ff')],
  [GIF, b => at(b, 0, 'GIF87a') || at(b, 0, 'GIF89a')],
  [WEBP, b => at(b, 0, 'RIFF') && at(b, 8, 'WEBP')]
])
const fileFormats = new Map([
  ['.pdf', [PDF, b => b.subarray(0, 1024).includes(Buffer.from('%PDF-'))]],
  ['.doc', [DOC, isOLE]],
  ['.docx', [DOCX, isZIP, [ZIP]]],
  ['.xls', [XLS, isOLE]],
  ['.xlsx', [XLSX, isZIP, [ZIP]]],
  ['.ppt', [PPT, isOLE]],
  ['.pptx', [PPTX, isZIP, [ZIP]]],
  ['.zip', [ZIP, isZIP, ['application/x-zip-compressed']]],
  ['.rar', [RAR, b => starts(b, '526172211a0700') || starts(b, '526172211a070100'), ['application/x-rar-compressed']]],
  ['.7z', [SEVENZIP, b => starts(b, '377abcaf271c')]],
  ['.gz', [GZIP, b => starts(b, '1f8b08'), ['application/x-gzip', 'application/x-compressed']]],
  ['.txt', ['text/plain']],
  ['.md', ['text/markdown', undefined, ['text/plain']]],
  ['.csv', ['text/csv', undefined, ['text/plain', XLS]]],
  ['.png', [PNG, imageFormats.get(PNG)]],
  ['.jpg', [JPG, imageFormats.get(JPG), ['image/jpg', 'image/pjpeg']]],
  ['.jpeg', [JPG, imageFormats.get(JPG), ['image/jpg', 'image/pjpeg']]],
  ['.gif', [GIF, imageFormats.get(GIF)]],
  ['.webp', [WEBP, imageFormats.get(WEBP)]]
])

function checkedUrl(value, { upgrade = false, base } = {}) {
  if (typeof value !== 'string' || value.length > 4096 ||
      /[\s\\]/u.test(value) || /^(?:https?:)?\/\/[^/?#]*@/iu.test(value)) {
    throw new Error('无效的 CC98 附件地址。')
  }
  let url
  try {
    url = new URL(value, base)
  } catch {
    throw new Error('无效的 CC98 附件地址。')
  }
  if (url.hostname !== HOST || url.username || url.password || url.port) {
    throw new Error('仅支持 file.cc98.org 的附件地址。')
  }
  if (upgrade && url.protocol === 'http:') url.protocol = 'https:'
  if (url.protocol !== 'https:') throw new Error('附件必须使用 HTTPS。')
  url.hash = ''
  return url
}

async function cancel(body) {
  if (body) await body.cancel().catch(() => {})
}

async function request(raw, { fetchImpl = fetch, signal, limit, accept }) {
  const timeout = AbortSignal.timeout(45_000)
  const active = signal ? AbortSignal.any([signal, timeout]) : timeout
  let url = checkedUrl(raw, { upgrade: true })
  for (let hop = 0; hop <= 3; hop++) {
    active.throwIfAborted()
    const response = await fetchImpl(url.href, {
      method: 'GET',
      signal: active,
      redirect: 'manual',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: accept }
    })
    if (REDIRECTS.has(response.status)) {
      await cancel(response.body)
      const location = response.headers.get('location')
      if (!location || hop === 3) throw new Error('附件跳转次数过多或地址缺失。')
      url = checkedUrl(location, { base: url })
      continue
    }
    const length = response.headers.get('content-length')
    if (response.status !== 200 || !response.body) {
      await cancel(response.body)
      throw new Error(`附件请求失败（HTTP ${response.status}）。`)
    }
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) {
      await cancel(response.body)
      throw new Error('附件超过大小限制或长度无效。')
    }
    let mimeType = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase()
    if (mimeType === 'image/jpg' || mimeType === 'image/pjpeg') mimeType = JPG
    return { response, url, mimeType, active }
  }
  throw new Error('附件跳转次数过多。')
}

async function* chunks(body, limit, signal) {
  let byteCount = 0
  for await (const row of body) {
    signal.throwIfAborted()
    byteCount += row.byteLength
    if (byteCount > limit) throw new Error('附件超过大小限制。')
    yield Buffer.from(row.buffer, row.byteOffset, row.byteLength)
  }
  signal.throwIfAborted()
  if (!byteCount) throw new Error('附件内容为空。')
}

export async function imageContent(input, { signal, fetchImpl } = {}) {
  const { response, mimeType, active } = await request(input?.url, {
    signal, fetchImpl, limit: IMAGE_LIMIT, accept: 'image/png,image/jpeg,image/gif,image/webp'
  })
  if (!imageFormats.has(mimeType) && !GENERIC.has(mimeType)) {
    await cancel(response.body)
    throw new Error('仅支持 PNG、JPEG、GIF 和 WebP 图像，不支持网页或 SVG。')
  }
  const data = []
  for await (const chunk of chunks(response.body, IMAGE_LIMIT, active)) data.push(chunk)
  const bytes = Buffer.concat(data)
  const format = [...imageFormats.entries()].find(([, matches]) => matches(bytes))?.[0]
  if (!format || (!GENERIC.has(mimeType) && mimeType !== format)) throw new Error('图像格式不符或内容无效。')
  return { type: 'image', data: bytes.toString('base64'), mimeType: format }
}

function parseFilename(filename, url) {
  let name = filename
  if (name === undefined) {
    try {
      const leaf = url.pathname.split('/').at(-1)
      name = leaf && decodeURIComponent(leaf)
    } catch {
      throw new Error('附件文件名编码无效。')
    }
  }
  if (typeof name !== 'string' || !name || name !== name.trim() || name.startsWith('.') ||
      /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069/\\:*?"<>|]/u.test(name) || basename(name) !== name ||
      name.endsWith('.') || Buffer.byteLength(name) > 180 ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new Error('附件文件名无效，需为不含目录的普通文件名。')
  }
  const format = fileFormats.get(extname(name).toLowerCase())
  if (!format) throw new Error('附件扩展名不受支持；不会保存网页、脚本或可执行文件。')
  return { name, format }
}

// Create each path component only after checking its parent; never intentionally
// follow an existing symlink, including a symlink in a configured directory.
async function privateDirectory(path) {
  const target = resolve(path)
  const root = parse(target).root
  if (!isAbsolute(target) || target === root) throw new Error('下载目录无效。')
  let current = root
  for (const name of target.slice(root.length).split(sep)) {
    current = join(current, name)
    let entry = await lstat(current).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    if (!entry) {
      await mkdir(current, { mode: 0o700 }).catch(error => {
        if (error.code !== 'EEXIST') throw error
      })
      entry = await lstat(current)
    }
    if (entry.isSymbolicLink() || !entry.isDirectory()) throw new Error('下载目录不能经过符号链接或非目录。')
  }
  if (await realpath(target) !== target) throw new Error('下载目录已变更。')
  const info = await lstat(target)
  if ((typeof process.getuid === 'function' && info.uid !== process.getuid()) ||
      (info.mode & 0o077) !== 0) throw new Error('下载目录须由当前用户拥有并仅对其开放（chmod 700）。')
  return target
}

async function persist(root, name, body, mimeType, matches, signal) {
  const temp = join(root, `.askcc98-${randomUUID()}.partial`)
  const f = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL |
    (constants.O_NOFOLLOW || 0), 0o600)
  try {
    let size = 0
    let prefix = Buffer.alloc(0)
    try {
      for await (const chunk of chunks(body, DOWNLOAD_LIMIT, signal)) {
        if (prefix.length < 1024) prefix = Buffer.concat([prefix, chunk.subarray(0, 1024 - prefix.length)])
        let offset = 0
        while (offset < chunk.length) {
          signal.throwIfAborted()
          const { bytesWritten } = await f.write(chunk, offset, chunk.length - offset, size + offset)
          if (bytesWritten <= 0) throw new Error('无法写入附件。')
          offset += bytesWritten
        }
        size += chunk.length
      }
      if (matches && !matches(prefix)) throw new Error('附件签名与文件格式不符。')
      if (mimeType.startsWith('text/') && /^\s*(?:<!doctype\s+html|<html[\s>]|<script[\s>]|<\?xml|<svg[\s>])/i.test(prefix.toString('utf8'))) {
        throw new Error('不保存网页或可执行脚本。')
      }
    } finally {
      await f.close()
    }
    const ext = extname(name)
    const stem = basename(name, ext)
    for (let i = 0; i < 100; i++) {
      signal.throwIfAborted()
      const dest = join(root, i ? `${stem} (${i})${ext}` : name)
      if (dirname(dest) !== root || await realpath(root) !== root) throw new Error('下载目录已变更。')
      try {
        // Atomic publish without replacement, including if the destination is a symlink.
        await link(temp, dest)
        return { path: dest, size, mimeType }
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
    }
    throw new Error('附件名称冲突次数过多。')
  } finally {
    await rm(temp, { force: true })
  }
}

export async function downloadAttachment(input, { signal, fetchImpl, downloadRoot } = {}) {
  const starting = checkedUrl(input?.url, { upgrade: true })
  // Fail before network I/O on an unsafe explicit local name.
  if (input?.filename !== undefined) parseFilename(input.filename, starting)
  const { response, url, mimeType: actual, active } = await request(starting.href, {
    signal, fetchImpl, limit: DOWNLOAD_LIMIT, accept: '*/*'
  })
  try {
    let selected
    try {
      selected = parseFilename(input?.filename, url)
    } catch (error) {
      if (input?.filename !== undefined) throw error
      selected = parseFilename(undefined, starting)
    }
    const { name, format: [mimeType, matches, aliases = []] } = selected
    if (!GENERIC.has(actual) && actual !== mimeType && !aliases.includes(actual)) {
      throw new Error('服务器返回的 MIME 类型与附件扩展名不符。')
    }
    const root = await privateDirectory(downloadRoot ?? (process.env.ASKCC98_DOWNLOAD_DIR ||
      join(homedir(), 'Downloads', 'askcc98')))
    return { ...await persist(root, name, response.body, mimeType, matches, active), url: url.href }
  } finally {
    await cancel(response.body)
  }
}
