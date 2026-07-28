# 演示脚本与截图准备

## 演示前准备

```powershell
cd "E:\AI\AI Application Development\qiuzhi2046\web-bookmark"
npm install
npm test
npm start
```

打开 `http://localhost:3000`。准备一个无需登录、服务端直接返回正文的公开 HTML 页面；动态渲染站点不适合作为演示样例。

## 5 分钟演示脚本

1. 展示首页三栏布局和“本地存储”标识。
2. 在顶部粘贴公开网页 URL，输入 `阅读, 演示`，点击“收进简藏”。
3. 指出自动出现的标题、摘要、标签和 Markdown 正文。
4. 在搜索框输入正文中的关键词，展示找回结果。
5. 点击“演示”标签，展示精确标签筛选，再点击“全部”。
6. 编辑标题、标签和 Markdown，点击“保存修改”。
7. 点击“下载 .md”，打开文件说明 YAML 元数据与来源链接。
8. 停止服务并再次运行 `npm start`，刷新页面，说明收藏仍在。
9. 点击“删除”，确认后展示记录消失。
10. 可选：收藏 `http://127.0.0.1/test`，展示安全失败状态、链接仍保留且正文可手工编辑。

## 微信文章浏览器辅助演示

1. 按 README 将 `browser-extension` 作为解压缩扩展加载到 Edge/Chrome。
2. 在浏览器中打开微信文章并完成站点要求的验证。
3. 点击“简藏 · 浏览器辅助收藏”，填写标签并收藏。
4. 点击“在简藏中打开”，确认旧的失败记录已按相同 URL 更新为 `ready`。
5. 展示标题、Markdown 正文、搜索和下载。

## 建议截图

截图应保存到 `output/playwright/`（该目录仅作本地验收材料，不要求提交）：

- `01-empty-home.png`：空状态与收藏表单
- `02-captured-detail.png`：自动标题、标签和 Markdown 详情
- `03-search-filter.png`：关键词或标签筛选结果
- `04-edited.png`：保存后的标题与正文
- `05-fetch-error.png`：抓取失败但链接保留的状态

截图前避免显示浏览器个人信息、系统路径、数据库内容或任何密钥。
