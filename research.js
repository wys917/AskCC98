import { message } from './forum.js'

function clean(content) {
  return String(content ?? '')
    .replace(/\[(img|upload|audio|video)(?:=[^\]]*)?\][\s\S]*?\[\/\1\]/gi, '〔媒体或附件〕')
    .replace(/\[quote(?:=[^\]]*)?\]/gi, '〔引用〕')
    .replace(/\[\/quote\]/gi, '〔引用结束〕')
    .replace(/\[\/?(?:b|i|u|color|size|font|align|center|url|bg)(?:=[^\]]*)?\]/gi, '')
    .replace(/\[(?:ac|em|cc98|tb|ms)\d+\]/gi, '')
    .replace(/\n{3,}/g, '\n\n').trim()
}

function attachments(content) {
  const result = []
  const seen = new Set()
  const tags = /\[(img|upload|audio|video)(?:=[^\]]*)?\]([\s\S]*?)\[\/\1\]/gi
  for (const [, kind, value] of String(content ?? '').matchAll(tags)) {
    const reference = value.trim().match(/(?:https?:)?\/\/[^\s\[\]<>"']+/i)?.[0]
    if (!reference) continue
    try {
      const url = new URL(reference.startsWith('//') ? 'https:' + reference : reference)
      if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'file.cc98.org' ||
          url.username || url.password || url.port || seen.has(url.href) || url.href.length > 2048) continue
      url.protocol = 'https:'
      url.hash = ''
      if (seen.has(url.href)) continue
      seen.add(url.href)
      result.push({ type: kind.toLowerCase() === 'img' ? 'image' : 'file', url: url.href })
      if (result.length === 12) break
    } catch {}
  }
  return result
}

function topic(t) {
  if (!Number.isSafeInteger(t?.id) || t.id < 1 || typeof t.title !== 'string') throw new Error('invalid topic')
  return {
    id: t.id, title: t.title.slice(0, 250), board: t.boardName, time: t.time,
    lastPostTime: t.lastPostTime, replies: t.replyCount,
    url: 'https://www.cc98.org/topic/' + t.id
  }
}

async function page(api, info, from, size, charFrom, width) {
  const rows = await api.posts(info.id, from, size)
  if (!Array.isArray(rows)) throw new Error('invalid posts')
  const posts = rows.slice(0, size).map((p, i) => {
    const body = p.isDeleted ? '〔已删除〕' : clean(p.content)
    return {
      offset: from + i, floor: p.floor, time: p.time,
      text: body.slice(charFrom, charFrom + width),
      ...(charFrom === 0 && !p.isDeleted ? { attachments: attachments(p.content) } : {}),
      nextCharFrom: body.length > charFrom + width ? charFrom + width : null
    }
  })
  const end = from + posts.length
  const more = posts.length === size && !(end > info.replies)
  return { ...info, posts, nextFrom: more ? end : null }
}

export async function read(api, { topicId, from, size, charFrom }) {
  const info = topic(await api.topic(topicId))
  if (info.id !== topicId) throw new Error('unexpected topic')
  return page(api, info, from, size, charFrom, 3000)
}

function recover(error, warnings, where) {
  if (/vpn login|missing oauth|timed out|login failed|not logged in|account not found|401|429|abort|timeout/i.test(error.message)) throw error
  warnings.push(where + ' · ' + message(error))
}

export async function research(api, { keywords, limit, from }) {
  const terms = [...new Set(keywords.map(k => k.toLowerCase()))]
  const candidates = new Map()
  const warnings = []
  let successful = 0
  let nextSearchFrom = null
  for (const term of terms) {
    try {
      const rows = await api.search(term, from)
      if (!Array.isArray(rows)) throw new Error('invalid search')
      if (rows.length >= 15) nextSearchFrom = from + 15
      const seen = new Set()
      for (const [rank, info] of rows.slice(0, 15).filter(t => t && !t.isDeleted).map(topic).entries()) {
        if (seen.has(info.id)) continue
        seen.add(info.id)
        const hit = candidates.get(info.id) ?? { info, score: 0 }
        // Reciprocal rank fusion rewards agreement between independent searches.
        hit.score += 1 / (20 + rank)
        candidates.set(info.id, hit)
      }
      successful++
    } catch (error) {
      recover(error, warnings, term)
    }
  }
  if (!successful) throw new Error('search failed')
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score)
  const topics = []
  for (const { info } of ranked.slice(0, limit)) {
    try {
      topics.push(await page(api, info, 0, 5, 0, 800))
    } catch (error) {
      recover(error, warnings, info.url)
      topics.push({ ...info, unavailable: true })
    }
  }
  return { topics, otherMatches: ranked.slice(limit, limit + 6).map(x => x.info), nextSearchFrom, warnings }
}
