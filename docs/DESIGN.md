# 简藏设计说明

## 目标

用最少的系统复杂度闭合这条路径：

`粘贴网址 → 抽取标题/正文 → Markdown + SQLite → 标签/搜索找回 → 编辑/下载/删除 → 重启仍在`

应用定位为本地单用户工具，因此选择一个 Node 进程、一个 SQLite 文件和无构建步骤的原生前端。这样既能演示完整产品闭环，也便于审阅和交付。

## 架构

- `server.mjs` 创建持久化存储并启动 HTTP 服务。
- `app.mjs` 只处理 HTTP 输入输出，抓取器与存储都可注入，便于集成测试。
- `db.mjs` 使用 Node 22 内置 `node:sqlite`。`normalized_url` 设为唯一键，同 URL 再收藏时更新已有记录。
- `fetcher.mjs` 先校验 URL 和 DNS，再用固定到已校验公网 IP 的 `http/https` 请求抓取；Readability 从 DOM 提取文章，Turndown 生成 Markdown。
- X 状态链接先读取官方 oEmbed 正文，再补充公开嵌入媒体元数据：X Article 使用原始标题，普通帖文使用正文首句。照片 Markdown 指向本机同源接口，由服务端按需读取 X 图片。
- `public/` 通过 Fetch API 调用 REST API。三栏布局分别承载筛选、收藏列表和编辑详情。

## 数据模型

`bookmarks` 表字段：

- `id`：SQLite 自增稳定 ID
- `url` / `normalized_url`：原始输入与去重键
- `title` / `markdown` / `excerpt`：可读内容
- `tags_json`：标签 JSON 数组
- `status`：`ready` 或 `error`
- `error_message`：抓取失败原因
- `created_at` / `updated_at`：ISO 时间

标签不做分类树。搜索使用标题、Markdown 和 URL 的 `LIKE` 匹配；标签筛选使用 SQLite `json_each` 精确匹配，避免子串误命中。

## 抓取安全

抓取层明确限制：

1. 仅接受 `http:` 与 `https:`。
2. DNS 返回任一回环、链路本地或常见内网地址即拒绝。
3. HTTP 连接使用已校验的解析结果，降低 DNS 重绑定风险。
4. 手动跟随最多 5 次重定向，并逐跳重新校验。
5. 10 秒超时；解压后的响应累计不超过 2 MiB。
6. 普通网页只接受 HTML/XHTML，不下载 PDF 或媒体；X 图片接口只允许 HTTPS 的 `pbs.twimg.com/media/` 路径，限制为图片响应和 8 MiB。
7. 不发送认证信息，不绕过登录或反爬。

这不是面向恶意公网用户的完整 URL 取证代理。若未来开放公网访问，还需要认证、速率限制、审计、域名策略、代理隔离和更完整的 IPv4-mapped IPv6 覆盖。

## 失败策略

“收藏链接”和“成功抽正文”是两个结果。抓取失败时仍写入 URL、标签、状态和错误信息；用户可以手工补标题与 Markdown，或稍后重新抓取。重新抓取失败不会覆盖已有手工正文。

## 参考边界

从 Wechat Note Helper 借鉴的是内容资产的产品思想：

- Markdown 文件包含稳定 ID、来源链接、标题和标签元数据
- URL 去重后更新
- 下载文件名过滤 Windows 非法字符

没有引入上游的 Obsidian 插件生命周期、Omnivore/GraphQL 数据源、VIP、合并笔记、图片下载或本地化流程。

## 主动放弃

本版本不包含账号、云同步、AI 摘要/自动标签、图片本地化、服务端动态页面渲染、PDF/音视频和多用户。浏览器辅助扩展只在用户主动点击时读取当前可见文章并发送到本机服务，不读取 Cookie 或浏览历史。
