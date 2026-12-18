import test from 'node:test'
import assert from 'node:assert/strict'
import { lstat, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { downloadAttachment, imageContent } from './media.js'

const host = 'https://file.cc98.org'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVGsAAAAASUVORK5CYII=', 'base64')
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n')
const docxSignature = Buffer.from('504b030414000000', 'hex')
const reply = (data, mimeType, headers = {}) =>
  new Response(data, { headers: { 'Content-Type': mimeType, ...headers } })
const noNetwork = () => { throw new Error('unexpected fetch') }

async function directory(t) {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'askcc98-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('loads CC98 image with TLS only, no cookies, no arbitrary redirect and valid MIME', async () => {
  const calls = []
  const value = await imageContent({ url: 'http://file.cc98.org/v2-upload/p.png#x' }, {
    fetchImpl: async (url, opts) => {
      calls.push(url)
      assert.equal(opts.method, 'GET')
      assert.equal(opts.redirect, 'manual')
      assert.equal(opts.credentials, 'omit')
      assert.equal(opts.referrerPolicy, 'no-referrer')
      assert.equal(Object.hasOwn(opts.headers, 'Authorization'), false)
      assert.equal(Object.hasOwn(opts.headers, 'Cookie'), false)
      return calls.length === 1 ? new Response(null, { status: 302, headers: { location: '/x/p.png' } })
        : reply(png, 'image/png; x=1')
    }
  })
  assert.deepEqual(calls, [host + '/v2-upload/p.png', host + '/x/p.png'])
  assert.deepEqual(value, { type: 'image', data: png.toString('base64'), mimeType: 'image/png' })
})

test('rejects foreign hosts, userinfo, untrusted redirects, HTTP downgrade and port overrides', async () => {
  for (const url of ['https://file.cc98.org.example/path', 'https://user@file.cc98.org/x.png',
    'https://@file.cc98.org/x.png', 'https://file.cc98.org:444/x.png', 'file:///etc/passwd']) {
    await assert.rejects(imageContent({ url }, { fetchImpl: noNetwork }), /附件地址|HTTPS/)
  }
  for (const location of ['https://example.com/x.png', 'http://file.cc98.org/x.png', '//user@file.cc98.org/x.png']) {
    let count = 0
    await assert.rejects(imageContent({ url: host + '/y.png' }, { fetchImpl: () => {
      count++
      return new Response(null, { status: 302, headers: { location } })
    } }), /附件地址|HTTPS/)
    assert.equal(count, 1)
  }
})

test('rejects response type substitution, unsupported formats and excessive image size', async () => {
  for (const [bytes, declared] of [[Buffer.from('<html>'), 'image/png'], [png, 'image/jpeg'],
    [png, 'text/html'], [Buffer.from('<svg/>'), 'image/svg+xml']]) {
    await assert.rejects(imageContent({ url: host + '/y.png' }, {
      fetchImpl: () => reply(bytes, declared)
    }), /图像/)
  }
  await assert.rejects(imageContent({ url: host + '/y.png' }, {
    fetchImpl: () => reply(png, 'image/png', { 'Content-Length': String(4 * 2 ** 20) })
  }), /超过/)
  let calls = 0
  const body = new ReadableStream({ pull(controller) {
    calls++
    controller.enqueue(new Uint8Array(2 * 2 ** 20))
  } })
  await assert.rejects(imageContent({ url: host + '/y.png' }, {
    fetchImpl: () => reply(body, 'image/png')
  }), /超过/)
  assert.ok(calls >= 2 && calls < 6)
})

test('saves PDF and DOCX with private permissions and never replaces an existing destination', async t => {
  const root = await directory(t)
  const file = join(root, '考试.pdf')
  await writeFile(file, 'keep')
  const value = await downloadAttachment({ url: host + '/xxx.pdf', filename: '考试.pdf' }, {
    downloadRoot: root, fetchImpl: () => reply(pdf, 'application/octet-stream')
  })
  assert.deepEqual(value, { path: join(root, '考试 (1).pdf'), size: pdf.byteLength, mimeType: 'application/pdf', url: host + '/xxx.pdf' })
  assert.equal(await readFile(file, 'utf8'), 'keep')
  assert.deepEqual(await readFile(value.path), pdf)
  assert.equal((await lstat(value.path)).mode & 0o777, 0o600)
  const docx = await downloadAttachment({ url: host + '/%E8%B5%84%E6%96%99.docx' }, {
    downloadRoot: root, fetchImpl: () => reply(docxSignature, 'application/octet-stream')
  })
  assert.equal(basename(docx.path), '资料.docx')
  assert.deepEqual(await readFile(docx.path), docxSignature)
  assert.ok(!(await readdir(root)).some(name => name.endsWith('.partial')))
})

test('rejects paths, active content and wrong signatures, without leaving partial files', async t => {
  const root = await directory(t)
  for (const filename of ['../outside.pdf', '..\\outside.pdf', 'normal.pdf.exe', '.private.pdf']) {
    await assert.rejects(downloadAttachment({ url: host + '/y.pdf', filename }, {
      downloadRoot: root, fetchImpl: noNetwork
    }), /文件名无效|不受支持/)
  }
  const bad = Buffer.from('<!DOCTYPE html><html>Login</html>')
  await assert.rejects(downloadAttachment({ url: host + '/y.pdf' }, {
    downloadRoot: root, fetchImpl: () => reply(bad, 'application/pdf')
  }), /签名/)
  await assert.rejects(downloadAttachment({ url: host + '/y.txt' }, {
    downloadRoot: root, fetchImpl: () => reply(bad, 'text/plain')
  }), /网页/)
  await assert.rejects(downloadAttachment({ url: host + '/y.pdf' }, {
    downloadRoot: root, fetchImpl: () => reply(pdf, 'text/html')
  }), /MIME/)
  assert.deepEqual(await readdir(root), [])
})

test('does not follow a symlink download directory or replace a symlink destination', async t => {
  const root = await directory(t)
  const other = await directory(t)
  await symlink(other, join(root, 'link'))
  await assert.rejects(downloadAttachment({ url: host + '/y.pdf' }, {
    downloadRoot: join(root, 'link', 'new-folder'), fetchImpl: () => reply(pdf, 'application/pdf')
  }), /符号链接/)
  assert.deepEqual(await readdir(other), [])
  const victim = join(other, 'protected.pdf')
  await writeFile(victim, 'protected')
  await symlink(victim, join(root, 'y.pdf'))
  const saved = await downloadAttachment({ url: host + '/y.pdf' }, {
    downloadRoot: root, fetchImpl: () => reply(pdf, 'application/pdf')
  })
  assert.equal(basename(saved.path), 'y (1).pdf')
  assert.equal(await readFile(victim, 'utf8'), 'protected')
  assert.equal((await lstat(join(root, 'y.pdf'))).isSymbolicLink(), true)
})

test('honors cancellation and advertised attachment limit before file creation', async t => {
  const root = await directory(t)
  await assert.rejects(downloadAttachment({ url: host + '/y.pdf' }, {
    downloadRoot: root, signal: AbortSignal.abort(), fetchImpl: noNetwork
  }), { name: 'AbortError' })
  await assert.rejects(downloadAttachment({ url: host + '/y.pdf' }, {
    downloadRoot: root, fetchImpl: () => reply(pdf, 'application/pdf', { 'Content-Length': String(65 * 2 ** 20) })
  }), /超过/)
  assert.deepEqual(await readdir(root), [])
})
