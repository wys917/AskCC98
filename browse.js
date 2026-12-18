// Bounded, read-only views of CC98's public forum data.
const ranges = new Set(['today', 'weekly', 'monthly', 'history'])
const maxFrom = 1_000_000
const maxSize = 20

function int(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new TypeError(`invalid ${label}: expected an integer between ${minimum} and ${maximum}`)
  }
  return value
}

function id(value, label) {
  return int(value, 1, Number.MAX_SAFE_INTEGER, label)
}

function phrase(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 60) {
    throw new TypeError(`invalid ${label}: expected 1–60 characters`)
  }
  return value.trim()
}

function rows(value, label) {
  if (!Array.isArray(value)) throw new Error(`invalid ${label} response`)
  return value
}

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`invalid ${label} response`)
  }
  return value
}

function text(value, maxLength) {
  return typeof value === 'string' ? value.slice(0, maxLength) : undefined
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function topic(raw) {
  const t = record(raw, 'topic')
  const topicId = id(t.id, 'topic id')
  if (typeof t.title !== 'string') throw new Error('invalid topic title')
  return {
    id: topicId,
    title: text(t.title, 250),
    boardId: count(t.boardId),
    boardName: text(t.boardName, 100),
    author: t.isAnonymous ? '(匿名)' : text(t.userName, 100),
    replyCount: count(t.replyCount),
    hitCount: count(t.hitCount),
    likeCount: count(t.likeCount),
    createTime: text(t.time, 60),
    lastPostTime: text(t.lastPostTime, 60),
    url: 'https://www.cc98.org/topic/' + topicId
  }
}

function topics(value, size) {
  return rows(value, 'topics').slice(0, size).filter(t => !t?.isDeleted).map(topic)
}

function paging(from, size) {
  return new URLSearchParams({ from: int(from, 0, maxFrom, 'from'), size: int(size, 1, maxSize, 'size') })
}

function page(value, from, size) {
  const examined = Math.min(rows(value, 'topics').length, size)
  const items = topics(value, size)
  return {
    count: items.length,
    examined,
    nextFrom: examined === size && from + examined <= maxFrom ? from + examined : null,
    topics: items
  }
}

export async function hotTopics(client, { range = 'today' } = {}) {
  if (!ranges.has(range)) throw new TypeError('invalid range: expected today, weekly, monthly or history')
  if (range === 'today') {
    const index = record(await client.get('/config/index'), 'index')
    return { range, hotTopics: topics(index.hotTopic ?? [], 10) }
  }
  return { range, hotTopics: topics(await client.get('/topic/hot-' + range), 10) }
}

export async function newTopics(client, { from = 0, size = maxSize } = {}) {
  const query = paging(from, size)
  return page(await client.get('/topic/new?' + query), from, size)
}

export async function listBoards(client) {
  const areas = rows(await client.get('/Board/all'), 'boards')
  return areas.map(a => {
    const area = record(a, 'area')
    return {
      area: text(area.name, 100),
      boards: rows(area.boards ?? [], 'area boards').map(b => {
        const board = record(b, 'board')
        return {
          id: id(board.id, 'board id'),
          name: text(board.name, 100),
          description: text(board.description, 50),
          todayCount: count(board.todayCount)
        }
      })
    }
  })
}

export async function boardTopics(client, { boardId, from = 0, size = maxSize, best = false } = {}) {
  id(boardId, 'boardId')
  if (typeof best !== 'boolean') throw new TypeError('invalid best: expected a boolean')
  const query = paging(from, size)
  const path = best ? '/topic/best/board/' + boardId : '/board/' + boardId + '/topic'
  return { boardId, best, ...page(await client.get(path + '?' + query), from, size) }
}

export async function searchBoard(client, { boardId, keyword, from = 0, size = maxSize, best = false } = {}) {
  keyword = phrase(keyword, 'keyword')
  const result = await boardTopics(client, { boardId, from, size, best })
  const needle = keyword.toLowerCase()
  const matches = result.topics.filter(t => t.title.toLowerCase().includes(needle))
  return {
    ...result,
    count: matches.length,
    topics: matches,
    keyword,
    from,
    scope: 'single_board_page_title_filter'
  }
}

export async function getUser(client, { userId, name } = {}) {
  const path = userId === undefined
    ? '/user/name/' + encodeURIComponent(phrase(name, 'name'))
    : '/user/' + id(userId, 'userId')
  const raw = record(await client.get(path), 'user')
  const foundId = id(raw.id, 'user id')
  if (userId !== undefined && foundId !== userId) throw new Error('unexpected user')
  const user = {
    id: foundId,
    name: text(raw.name, 100),
    introduction: text(raw.introduction, 500),
    postCount: count(raw.postCount),
    fanCount: count(raw.fanCount)
  }
  let recent
  try {
    recent = await client.get('/user/' + foundId + '/recent-topic?' +
      new URLSearchParams({ userid: foundId, from: 0, size: 10 }))
  } catch (error) {
    if (error?.status !== 404 && error?.statusCode !== 404 &&
        !/^(?:CC98 API |HTTP )?404(?:[\s:]|$)/.test(String(error?.message))) throw error
    return { user, recentTopics: [], recentTopicsUnavailable: true }
  }
  return { user, recentTopics: topics(recent, 10) }
}
