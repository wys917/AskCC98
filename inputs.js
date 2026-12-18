// The public JSON schemas and the runtime validator share the same constraints.
function integer(minimum, maximum, fallback, description) {
  return { type: 'integer', minimum, maximum, default: fallback, description }
}

export const researchInput = {
  type: 'object', required: ['keywords'], additionalProperties: false,
  properties: {
    keywords: {
      type: 'array', minItems: 1, maxItems: 3,
      items: { type: 'string', minLength: 1, maxLength: 60 },
      description: '从问题提取 1–3 个独立短语，每个单独搜索。'
    },
    limit: integer(1, 5, 3, '读取主题数'),
    from: integer(0, 1000000, 0, '每组搜索结果的起始偏移，下一批加 15')
  }
}

export const readInput = {
  type: 'object', required: ['topicId'], additionalProperties: false,
  properties: {
    topicId: integer(1, Number.MAX_SAFE_INTEGER, undefined, '主题 ID'),
    from: integer(0, 1000000, 0, '楼层偏移，0 从主楼开始'),
    size: integer(1, 10, 5, '读取楼层数'),
    charFrom: integer(0, 1000000, 0, '长楼层的字符偏移，与 size=1 配合续读')
  }
}

function object(properties = {}, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

const page = {
  from: integer(0, 1000000, 0, '分页偏移；使用结果的 nextFrom 续查'),
  size: integer(1, 20, 20, '每页最多 20 条')
}
const identifier = label => integer(1, Number.MAX_SAFE_INTEGER, undefined, label)
const text = (maxLength, description) => ({ type: 'string', minLength: 1, maxLength, description })
const board = {
  boardId: identifier('版面 ID'),
  ...page,
  best: { type: 'boolean', default: false, description: '为 true 时浏览本版精华帖' }
}

export const hotInput = object({
  range: { type: 'string', enum: ['today', 'weekly', 'monthly', 'history'], default: 'today' }
})
export const newInput = object(page)
export const boardsInput = object()
export const boardInput = object(board, ['boardId'])
export const boardSearchInput = object({ ...board, keyword: text(60, '筛选本页主题标题的词语') }, ['boardId', 'keyword'])
export const userInput = {
  ...object({ userId: identifier('用户 ID'), name: text(80, '精确的论坛用户名') }),
  anyOf: [{ required: ['userId'] }, { required: ['name'] }]
}
export const statusInput = object({
  probe: { type: 'boolean', default: true, description: 'false 只检查本地保存的状态，不访问网络' }
})
export const imageInput = object({ url: text(2048, 'CC98 帖子图片的 file.cc98.org 地址') }, ['url'])
export const downloadInput = object({
  url: text(2048, 'CC98 帖子附件的 file.cc98.org 地址'),
  filename: text(180, '可选的文件名，不能含路径')
}, ['url'])

export function validate(schema, args) {
  if (args === undefined) args = {}
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(k => !Object.hasOwn(schema.properties, k))) return null
  const parsed = {}
  for (const [key, rule] of Object.entries(schema.properties)) {
    const exists = Object.hasOwn(args, key)
    const value = exists ? args[key] : rule.default
    if (value === undefined && !exists) {
      if (schema.required?.includes(key)) return null
      continue
    }
    if (rule.type === 'integer') {
      if (!Number.isSafeInteger(value) || value < rule.minimum || value > rule.maximum) return null
      parsed[key] = value
    } else if (rule.type === 'array') {
      if (!Array.isArray(value) || value.length < rule.minItems || value.length > rule.maxItems) return null
      if (value.some(v => typeof v !== 'string' || !v.trim() || v.length > rule.items.maxLength)) return null
      parsed[key] = value.map(v => v.trim())
    } else if (rule.type === 'boolean') {
      if (typeof value !== 'boolean') return null
      parsed[key] = value
    } else if (rule.type === 'string') {
      if (typeof value !== 'string' || !value.trim() || value.length > (rule.maxLength ?? 2048)) return null
      const trimmed = value.trim()
      if (rule.enum && !rule.enum.includes(trimmed)) return null
      parsed[key] = trimmed
    } else return null
  }
  if (schema.anyOf && !schema.anyOf.some(cond => cond.required.every(key => Object.hasOwn(parsed, key)))) return null
  return parsed
}
