# 简藏

简藏是一个本地优先、单用户的极简网址收藏夹。粘贴一个网页 URL，它会尝试提取标题与正文、转换成 Markdown 并写入 SQLite；之后可以用关键词或标签找回、编辑、重新抓取、删除，或下载独立的 `.md` 文件。

## 功能

- 粘贴 `http/https` URL，自动提取标题、正文和摘要
- 使用 Mozilla Readability 识别正文，Turndown 转换 Markdown
- 多级解析：Readability → JSON-LD/文章容器/OpenGraph → X oEmbed/嵌入媒体元数据
- X 帖文使用正文首句作为标题，X Article 优先使用原始标题；照片恢复为远程 Markdown 图片
- 浏览器辅助收藏：导入已在 Edge/Chrome 中正常显示的微信及动态文章
- 标签、关键词搜索与标签筛选
- 标题、标签、Markdown 正文编辑
- 删除、重新抓取、打开原文、Markdown 下载
- SQLite 本地持久化；同一规范化 URL 会更新原记录而非重复创建
- 抓取失败时保留链接，显示明确错误，并允许手工编辑正文
- 识别微信、Cloudflare 等验证/访问限制页面，避免把拦截文案误存为正文
- SSRF 基础防护：拒绝 localhost、回环及常见内网地址；限制超时、响应大小和重定向次数

## 快速开始

要求 Node.js 22.5 或更高版本（使用内置 `node:sqlite`）。

```powershell
cd "E:\AI\AI Application Development\qiuzhi2046\web-bookmark"
npm install
npm start
```

浏览器打开 [http://localhost:3000](http://localhost:3000)。默认数据库位于 `data/bookmarks.db`，端口和数据库路径可通过环境变量覆盖：

```powershell
$env:PORT=3100
$env:DB_PATH="E:\path\to\bookmarks.db"
npm start
```

## 微信等受限文章：浏览器辅助收藏

当微信、X 长文章或动态站点对服务器返回验证码时，可以从已经正常显示文章的 Edge/Chrome 页面导入。扩展不会读取 Cookie、密码或浏览历史，只在你点击扩展按钮时读取当前标签页的标题和正文，并发送到本机 `http://127.0.0.1:3000`。

### Edge 安装

1. 保持 `npm start` 正在运行。
2. 打开 `edge://extensions`。
3. 打开页面左侧的“开发人员模式”。
4. 点击“加载解压缩的扩展”。
5. 选择本项目的 `browser-extension` 文件夹。
6. 把“简藏 · 浏览器辅助收藏”固定到工具栏。

### Chrome 安装

1. 打开 `chrome://extensions`。
2. 打开右上角“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择 `browser-extension` 文件夹。

### 使用

1. 在浏览器中打开微信文章并按页面要求完成验证，直到正文可见。
2. 点击工具栏上的简藏扩展。
3. 可填写标签，然后点击“提取并收藏”。
4. 成功后点击“在简藏中打开”检查 Markdown。

扩展优先识别微信 `#js_content`、X Article、Schema.org `articleBody`、`article` 和常见博客正文容器。导入内容仍会在服务端移除脚本、表单、iframe 和事件属性。相同 URL 会更新原先失败的记录。

## 测试

```powershell
npm run check
npm test
```

测试覆盖 URL 规范化、标签去重、Markdown 导出、内网地址阻断、Readability 转换、收藏增删改查、搜索/标签筛选、失败保留以及关闭并重新打开 SQLite 后的数据持久性。

## API 摘要

| 方法 | 路径 | 作用 |
|---|---|---|
| `POST` | `/api/bookmarks` | 收藏并抓取 URL |
| `GET` | `/api/bookmarks?q=&tag=` | 列表、关键词搜索、标签筛选 |
| `GET` | `/api/bookmarks/:id` | 收藏详情 |
| `PUT` | `/api/bookmarks/:id` | 修改标题、标签、Markdown |
| `DELETE` | `/api/bookmarks/:id` | 删除收藏 |
| `POST` | `/api/bookmarks/:id/refetch` | 重新抓取 |
| `GET` | `/api/bookmarks/:id/download` | 下载 Markdown |
| `GET` | `/api/tags` | 标签及计数 |
| `GET` | `/api/media/x?url=` | 受限的 X 图片同源代理，仅允许 `pbs.twimg.com/media/` |

## 安全与限制

简藏不绕过登录、验证码或站点反爬策略。抓取只支持公开的静态 HTML 页面，默认 10 秒超时、2 MiB 解压后正文上限和最多 5 次重定向；每次重定向都会重新校验目标并把连接固定到已校验的公网 IP。抓取错误不会导致链接丢失。

若网站返回“环境异常”“去验证”“Verify you are human”等验证页，简藏会将记录标记为抓取失败而不是保存该页面。旧版本已经误存的高置信验证文案会在服务启动时清理，URL 和标签仍然保留。

### 可选的免费 Reader API

简藏内置 Jina Reader 回退，但出于隐私考虑默认关闭。启用后，本地解析失败的 URL 会发送给 Jina AI，由其浏览器渲染并返回 Markdown。基础接口无需密钥，适合个人低频使用：

```powershell
$env:READER_FALLBACK="jina"
npm start
```

如果申请了免费的 Jina API Key，可以同时设置以获得更高限额：

```powershell
$env:READER_FALLBACK="jina"
$env:JINA_API_KEY="jina_你的密钥"
npm start
```

恢复默认、禁止向 Reader 服务发送 URL：

```powershell
$env:READER_FALLBACK="off"
Remove-Item Env:JINA_API_KEY -ErrorAction SilentlyContinue
npm start
```

无论是否启用 Reader，localhost、回环和内网地址都会在调用第三方前被拒绝。Jina 密钥只发送到 `r.jina.ai`，不会发送给原文章站点。

### X/Jina 的可选网络代理

在 X 等站点直连受限的网络中，可以只让固定平台 API 走本机 HTTP 代理。普通文章 URL 不会使用这个代理：

```powershell
$env:PLATFORM_API_PROXY="http://127.0.0.1:10808"
npm start
```

这不会修改 Windows 全局代理，也不会把任意目标 URL 的直接抓取改为代理抓取。关闭时执行：

```powershell
Remove-Item Env:PLATFORM_API_PROXY -ErrorAction SilentlyContinue
```

当前主动不支持账号、云同步、多用户、AI 摘要/自动标签、图片文件本地化、服务端动态 JavaScript 渲染、PDF、音视频和自动读取登录后内容。X 照片通过仅允许 `pbs.twimg.com/media/` 的本机同源接口加载，因此查看带图 Markdown 时需要保持简藏服务运行；对应平台若改变公开嵌入接口，可能需要更新解析适配。SQLite 的并发模型面向本地单进程演示，不定位为公网多租户服务。

## 项目结构

```text
web-bookmark/
├─ browser-extension/       Edge/Chrome 浏览器辅助收藏扩展
├─ public/                 原生 HTML/CSS/JavaScript 前端
├─ src/
│  ├─ app.mjs             Express API
│  ├─ db.mjs              SQLite 数据访问
│  ├─ fetcher.mjs         安全抓取、正文提取与 Markdown 转换
│  ├─ server.mjs          服务入口
│  └─ utils.mjs           URL、标签、导出与文件名工具
├─ test/                   Node Test 自动化测试
├─ docs/
│  ├─ DESIGN.md           设计与取舍
│  └─ DEMO.md             演示脚本和截图清单
└─ AI_COLLABORATION.md     AI 协作记录
```

## 来源与许可

本项目是为“网址收藏夹”题目独立实现的二次开发作品。设计上参考了 **Wechat Note Helper / obsidian-notehelper** 中 Markdown 模板、来源与标签元数据、稳定 ID/URL 去重更新、文件名清理等思想，但没有复制或继承其 Obsidian、Omnivore、GraphQL、VIP、图片本地化等插件架构。

项目保留上游 MIT 署名，详见 [LICENSE](LICENSE)。
