import { connect, status, message } from './forum.js'
import { transport } from './webvpn.js'
import { research, read } from './research.js'
import { hotTopics, newTopics, listBoards, boardTopics, searchBoard, getUser } from './browse.js'
import { imageContent, downloadAttachment } from './media.js'
import {
  researchInput, readInput, hotInput, newInput, boardsInput, boardInput,
  boardSearchInput, userInput, statusInput, imageInput, downloadInput, validate
} from './inputs.js'

const t = (name, inputSchema, description, run, kind = 'forum') => ({
  name, inputSchema, description, run, kind
})

export const tools = [
  t('cc98_research', researchInput, '回答浙大 CC98 问题时先用。搜索、合并主题并读前五楼。otherMatches 只有标题，需继续读帖。', research),
  t('cc98_read', readInput, '按主题 ID 读楼层及原帖附件链接。楼层续查用 nextFrom；长文续读使用 offset、size=1 和 nextCharFrom。', read),
  t('cc98_hot_topics', hotInput, '获取今日十大、本周热门、本月热门或历史热门。结果只包含主题列表。', hotTopics),
  t('cc98_new_topics', newInput, '获取全站新帖列表；按 nextFrom 分页。', newTopics),
  t('cc98_list_boards', boardsInput, '获取可见的版面及版面 ID，按分区排列。', listBoards),
  t('cc98_board_topics', boardInput, '按版面 ID 浏览主题；best=true 时只浏览精华，按 nextFrom 分页。', boardTopics),
  t('cc98_board_search', boardSearchInput, '关键词筛选指定版面的一页主题标题，可选精华。逐页用 nextFrom 查找；一页无匹配不代表全版没有。', searchBoard),
  t('cc98_get_user', userInput, '按准确用户名或 ID 查可见论坛资料及近期主题。', getUser),
  t('cc98_status', statusInput, '检查直连或 WebVPN 和 CC98 登录；probe=false 只检查本机状态。', status, 'status'),
  t('cc98_get_image', imageInput, '显示 cc98_read 返回的 CC98 图像。只可使用论坛文件域名。', imageContent, 'image'),
  t('cc98_download', downloadInput, '原样保存 CC98 帖子附件到运行服务的电脑；不得传目录，不覆盖既有文件。', downloadAttachment, 'download')
]

export async function invoke(tool, args, signal) {
  if (tool.kind === 'forum') return tool.run(await connect(signal), args)
  if (tool.kind === 'status') return tool.run(args, signal)
  return tool.run(args, { signal, fetchImpl: await transport(signal, { media: true }) })
}

export function describeTools() {
  return tools.map(({ run, kind, ...tool }) => ({
    ...tool,
    annotations: {
      readOnlyHint: kind !== 'download', destructiveHint: false, openWorldHint: true,
      ...(kind === 'download' ? { idempotentHint: false } : {})
    }
  }))
}

export { message, validate }
