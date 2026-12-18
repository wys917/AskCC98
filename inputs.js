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

export function validate(schema, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(k => !Object.hasOwn(schema.properties, k))) return null
  const parsed = {}
  for (const [key, rule] of Object.entries(schema.properties)) {
    const value = Object.hasOwn(args, key) ? args[key] : rule.default
    if (rule.type === 'integer') {
      if (!Number.isSafeInteger(value) || value < rule.minimum || value > rule.maximum) return null
      parsed[key] = value
    } else {
      if (!Array.isArray(value) || value.length < rule.minItems || value.length > rule.maxItems) return null
      if (value.some(v => typeof v !== 'string' || !v.trim() || v.length > rule.items.maxLength)) return null
      parsed[key] = value.map(v => v.trim())
    }
  }
  return parsed
}
