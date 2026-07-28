import path from "node:path";
import { fileURLToPath } from "node:url";
import { BookmarkStore } from "./db.mjs";
import { createApp } from "./app.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbPath = process.env.DB_PATH || path.join(root, "data", "bookmarks.db");
const port = Number(process.env.PORT || 3000);
const store = new BookmarkStore(dbPath);
const server = createApp({ store }).listen(port, () => {
  console.log(`简藏已启动：http://localhost:${port}`);
  console.log(`数据文件：${dbPath}`);
  const fallback = (process.env.READER_FALLBACK ?? "off").toLowerCase();
  console.log(
    fallback === "jina"
      ? `第三方文章回退：Jina Reader（${process.env.JINA_API_KEY ? "已配置 API Key" : "无密钥免费模式"}）`
      : "第三方文章回退：已关闭（URL 不会发送给 Reader 服务）"
  );
  console.log(
    process.env.PLATFORM_API_PROXY
      ? "固定平台 API 代理：已配置"
      : "固定平台 API 代理：未配置"
  );
});

function shutdown() {
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
