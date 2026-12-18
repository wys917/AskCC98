import { join } from 'node:path'
import { directory } from './config.js'
import { connect } from './forum.js'
import { openIndex, indexTopic, findAuthor, readMatch } from './author-index.js'

const [command, ...args] = process.argv.slice(2)
const arity = { add: [1, 3], find: [1, 3], read: [3, 3] }
const range = Object.hasOwn(arity, command) ? arity[command] : null
if (!range || args.length < range[0] || args.length > range[1] || args.some(s => !/^\d+$/.test(s))) {
  console.error('用法：node author-index-cli.js add <主题ID> [起始偏移] [页数] | find <UID> [偏移] [条数] | read <UID> <主题ID> <回复ID>')
  process.exitCode = 2
} else {
  const [a, b, c] = args.map(Number)
  let db
  try {
    db = openIndex(join(directory, 'author-index', 'floors.sqlite'))
    const signal = AbortSignal.timeout(40000)
    let result
    if (command === 'find') result = findAuthor(db, { uid: a, from: b, size: c })
    if (command === 'add') result = await indexTopic(db, await connect(signal), { topicId: a, from: b, pages: c }, { signal })
    if (command === 'read') result = await readMatch(db, await connect(signal), { uid: a, topicId: b, postId: c }, { signal })
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally { db?.close() }
}
