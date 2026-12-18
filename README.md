# AskCC98

**让 AI 帮你搜浙大 CC98：多词找帖、合并重复结果，再带着原帖链接回答。**

AskCC98 是一个只读的 CC98 搜索工具，可接入支持 MCP 的 AI 客户端，也能直接在终端运行。适合查课程经验、历年卷和校园信息，尤其是同一个主题有好几种叫法的时候。

**Node.js 22+ · 无第三方依赖 · 支持命令行和 MCP**

[快速开始](#快速开始) · [接入 AI](#接入-ai) · [登录与网络](#登录与网络)

## 它怎么工作

比如要找计网历年卷，可以同时搜「计算机网络」「计网回忆卷」「计网期末」。AskCC98 合并搜索结果，优先读取排在前面的帖子，并按找到的内容返回楼层、日期和原帖链接。

```mermaid
flowchart LR
    A["AI 或终端"] --> B["用多个关键词搜索 CC98"]
    B --> C["合并重复帖子并排序"]
    C --> D["读取入选帖"]
    D --> E["返回内容、楼层和原帖链接"]
```

AskCC98 自身不运行模型，不需要模型 API Key。真实查询需要 CC98 账号、可访问论坛的网络，以及获准使用密码登录的 CC98 OAuth 客户端。

## 快速开始

首次使用时克隆仓库并复制配置模板。已有 `.env` 时保留原文件。

```sh
git clone https://github.com/wys917/AskCC98.git
cd AskCC98
cp -n .env.example .env
chmod 600 .env
```

填写你获授权的应用配置和论坛用户名。请向应用管理员或 CC98 服务方确认授权，密钥不要提交到仓库。登录使用 CC98 OpenID 的密码授权，申请 `cc98-api openid offline_access` 范围。

```dotenv
CC98_CLIENT_ID="你的应用 ID"
CC98_CLIENT_SECRET='你的应用密钥'
CC98_USERNAME="你的论坛用户名"
CC98_PASSWORD=''
```

```sh
node login.js
node ask.js "紫金港" "自习室"
```

默认在终端隐藏输入密码。若选择在本机 `.env` 填写密码，首次查询和刷新失败时可自动登录。文件是明文，请妥善保管。系统环境变量优先于文件。若未设置两个应用参数，可在下文配置目录的 `oauth.json` 中提供 `client_id` 和 `client_secret`。这两个参数必须成对配置。

终端搜索返回 JSON。可分别输入最多三个关键词。服务会串行搜索，合并重复主题，并根据多次搜索中的名次排序。每次搜索后至少间隔 2.1 秒，遇到论坛的搜索冷却提示再等待并重试一次。没有可读结果时可换个简称或减少关键词。

## 接入 AI

在支持本地 MCP 的客户端中添加以下 stdio 配置，将示例路径换成实际的绝对路径。若图形界面找不到 node，请将 command 换成 Node.js 可执行文件的绝对路径。

```json
{
  "mcpServers": {
    "askcc98": {
      "command": "node",
      "args": ["/absolute/path/to/AskCC98/server.js"]
    }
  }
}
```

可直接提问 “查 CC98，紫金港期末周晚上哪里能自习？只引用最近两个学期的讨论，附原帖和楼层。”

如已安装并登录 Codex CLI，可用 `node chat.js` 在这一次会话中加载 AskCC98。只有这个快捷入口调用外部 codex 命令。AskCC98 自身不运行模型，也不需要单独的模型密钥。

| 工具 | 参数与用途 |
| --- | --- |
| cc98_research | keywords 为 1–3 个短语，每词搜索 15 条。limit 为 1–5，默认读前三帖的前五楼。用 nextSearchFrom 作为下一次的 from。otherMatches 仅含候选主题信息。 |
| cc98_read | topicId 为正整数。from 从 0 开始，用 nextFrom 翻页，每次 size 为 1–10。续读长文时传该楼 offset 作为 from、size 取 1、nextCharFrom 作为 charFrom。首段另附经检查的帖子附件链接。 |
| cc98_hot_topics | range 可为 today、weekly、monthly 或 history，默认 today。返回主题及原帖链接。 |
| cc98_new_topics | from 默认 0，size 默认 20（1–20），用 nextFrom 翻页。 |
| cc98_list_boards | 按分区列出可见版面和版面 ID。 |
| cc98_board_topics | 传 boardId；best=true 浏览精华。分页同新帖。 |
| cc98_board_search | 传 boardId 和 keyword（也可只看精华）；筛选当前页的标题，用 nextFrom 继续。单页没匹配不等于全版没有；正文或回复用搜索后读帖核对。 |
| cc98_get_user | 传 userId 或精确用户名 name，返回账号公开资料与近期帖。不返回邮箱、登录时间或认证信息。 |
| cc98_status | 默认验证 /me；probe=false 只看本地是否保存了会话，不发网络请求。 |
| cc98_get_image | 用 cc98_read 附带的图片链接；将图像交给 MCP 客户端。 |
| cc98_download | 传 cc98_read 附带的文件链接，可选 filename（仅文件名）。保留 PDF、Word 等原格式，返回服务本机保存位置。 |

命令行也能调用这些工具，参数为 JSON，工具名不带 cc98_ 前缀：

```sh
node browse-cli.js hot_topics '{"range":"weekly"}'
node browse-cli.js board_topics '{"boardId":68,"best":true,"size":5}'
node browse-cli.js board_search '{"boardId":68,"keyword":"自习","size":20}'
node browse-cli.js status '{"probe":false}'
```

图片和下载只接受 CC98 的 `file.cc98.org` 文件链接；兼容同域旧 HTTP 链接并自动改用 HTTPS。图片最多 3 MiB，附件最多 64 MiB，不接受网页和可执行文件。下载仅在显式调用时发生，默认保存到运行服务的电脑的 `~/Downloads/askcc98`，也可在启动服务时通过 `ASKCC98_DOWNLOAD_DIR` 指定私人目录（目录需仅当前用户可访问）。下载不覆盖现有文件，也不自动打开或解压。远端运行时，返回的路径属于服务所在电脑，不会自动变成当前客户端的附件。

搜索摘要每楼最多 800 个 UTF-16 代码单元，续读每楼最多 3000 个。主题搜索可能漏掉仅在回复中出现的关键词。请核对原帖，区分个人经验和官方规定。服务按行处理 MCP stdio JSON-RPC，支持握手、ping、工具列表、调用和取消。

## 按 UID 查已索引的楼层（实验功能）

此功能用 Node.js 内置 SQLite，建议使用 Node.js **22.13+**。只索引你明确指定、当前账号可访问的主题页，不扫描全站、不在后台运行。数据库仅存 UID、主题 ID、回复 ID、楼层、时间和内部分页位置，不存用户名或正文；匿名、已删除或作者信息不明确的楼层不收录。

```sh
# 索引主题 12345 的第一页；每次最多 3 页，每页 10 楼
node author-index-cli.js add 12345 0 1
# 纯本地查询 UID 67890，输出楼层直链和实际覆盖页数
node author-index-cli.js find 67890
# 用 find 返回的真实 postId 替换 45678；最多回读命中所在的一页
node author-index-cli.js read 67890 12345 45678
```

索引位于 AskCC98 配置目录的 `author-index/floors.sqlite`。同一索引只能用原登录账号做在线写入或取正文；换账号前请使用独立的配置目录。按 `nextFrom` 手动续查；旧帖新增回复需要再次索引相应页面。结果只覆盖已索引页，不能当作该用户在 CC98 的全部发言。若正文变得不可见、帖子删除、楼层发生移动或刚查到权限变化，在线读取会重新校验；离线结果可能过时，请妥善保存并避免转发索引文件。

## 登录与网络

- 论坛登录记录存放在 `~/.config/askcc98/accounts.json`，设置 XDG_CONFIG_HOME 时使用其下的 askcc98 目录。优先匹配配置中的用户名和可选的 CC98_ACCOUNT 别名。无配置时使用最近保存的账号。
- `node login.js -u 用户名 -a 别名` 可手动登录。`node login.js --logout` 清除 AskCC98 所有本地论坛令牌。若要停用自动登录，请同时移除保存的密码。
- 默认优先直连。校外可先连接学校 VPN，或运行 `node vpn.js login` 在终端登录浙大 WebVPN。成功后切换为 vpn 模式，仅将会话保存在配置目录的 vpn.json。会话过期后请重新登录。遇到验证码或二次确认时请使用学校提供的交互式网络接入方式。
- `node vpn.js mode auto` 在直连网络失败且已有会话时尝试 WebVPN。另可选择 direct 或 vpn。`node vpn.js status` 显示本地配置，`node vpn.js test` 检查认证服务连通性，`node vpn.js logout` 清除会话并尝试注销。
- 兼容原有 npm 脚本。旧版 CC98-CLI 的登录状态和 VPN 配置不再读取，升级后需在 AskCC98 内登录。

## 隐私与开发

论坛接收搜索词，AI 客户端及其模型提供商可能收到帖子内容。只查询你有权访问和使用的资料。论坛正文可能包含个人信息和诱导操作的指令。服务不主动保存帖子；仅显式下载附件时写入本地，不提供发帖或私信。不要把登录文件、密钥或论坛隐私内容上传到公开仓库。

在项目目录运行 `node --test`。测试通过临时目录和模拟 HTTP 响应覆盖登录、刷新、限频、版面/用户分页、附件安全、WebVPN 及 MCP 通信，无需账号或网络。

本项目与 CC98 官方无隶属关系。项目采用 [MIT 许可证](LICENSE)，参考实现及版权说明见 [第三方声明](THIRD_PARTY_NOTICES.md)。
