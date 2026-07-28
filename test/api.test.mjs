import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BookmarkStore } from "../src/db.mjs";
import { createApp } from "../src/app.mjs";

async function withServer(run) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jiancang-"));
  const dbPath = path.join(temp, "bookmarks.db");
  const store = new BookmarkStore(dbPath);
  const fetchArticle = async (url) => ({
    title: url.includes("second") ? "第二篇文章" : "测试文章",
    markdown: "# 正文\n\n这是可搜索的产品设计内容。",
    excerpt: "这是摘要",
    finalUrl: url
  });
  const server = createApp({ store, fetchArticle }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, dbPath, store });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function json(base, route, options = {}) {
  const response = await fetch(`${base}${route}`, {
    headers: { "content-type": "application/json" },
    ...options
  });
  const body = response.status === 204 ? null : await response.json();
  return { response, body };
}

test("bookmark lifecycle covers create, dedupe, search, edit, download and delete", async () => {
  await withServer(async ({ base }) => {
    const created = await json(base, "/api/bookmarks", {
      method: "POST",
      body: JSON.stringify({ url: "https://example.com/article#top", tags: "阅读, 产品" })
    });
    assert.equal(created.response.status, 201);
    assert.equal(created.body.title, "测试文章");
    assert.deepEqual(created.body.tags, ["阅读", "产品"]);

    const duplicate = await json(base, "/api/bookmarks", {
      method: "POST",
      body: JSON.stringify({ url: "https://example.com/article", tags: ["重读"] })
    });
    assert.equal(duplicate.body.id, created.body.id);

    const search = await json(base, "/api/bookmarks?q=产品设计");
    assert.equal(search.body.length, 1);
    const byTag = await json(base, "/api/bookmarks?tag=重读");
    assert.equal(byTag.body.length, 1);

    const updated = await json(base, `/api/bookmarks/${created.body.id}`, {
      method: "PUT",
      body: JSON.stringify({ title: "已编辑标题", markdown: "手工正文", tags: "手工" })
    });
    assert.equal(updated.body.title, "已编辑标题");
    assert.equal(updated.body.markdown, "手工正文");

    const download = await fetch(`${base}/api/bookmarks/${created.body.id}/download`);
    assert.match(download.headers.get("content-type"), /text\/markdown/);
    assert.match(await download.text(), /手工正文/);

    const removed = await fetch(`${base}/api/bookmarks/${created.body.id}`, { method: "DELETE" });
    assert.equal(removed.status, 204);
    assert.equal((await json(base, "/api/bookmarks")).body.length, 0);
  });
});

test("failed extraction preserves the link and manual markdown", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jiancang-error-"));
  const store = new BookmarkStore(path.join(temp, "bookmarks.db"));
  const app = createApp({
    store,
    fetchArticle: async () => { throw new Error("站点拒绝访问"); }
  });
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const { body } = await json(base, "/api/bookmarks", {
      method: "POST",
      body: JSON.stringify({ url: "https://example.com/fail", markdown: "手工保留" })
    });
    assert.equal(body.status, "error");
    assert.equal(body.markdown, "手工保留");
    assert.match(body.error_message, /拒绝访问/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("legacy WeChat challenge content is repaired without deleting the bookmark", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jiancang-repair-"));
  const store = new BookmarkStore(path.join(temp, "bookmarks.db"));
  const saved = store.upsert({
    url: "https://mp.weixin.qq.com/s/example",
    normalized_url: "https://mp.weixin.qq.com/s/example",
    title: "mp.weixin.qq.com",
    markdown: "## 环境异常\n\n当前环境异常，完成验证后即可继续访问。\n\n去验证",
    excerpt: "当前环境异常，完成验证后即可继续访问。",
    tags: ["微信"],
    status: "ready",
    error_message: ""
  });
  const server = createApp({
    store,
    fetchArticle: async () => { throw new Error("not used"); }
  }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const { body } = await json(base, `/api/bookmarks/${saved.id}`);
    assert.equal(body.status, "error");
    assert.equal(body.markdown, "");
    assert.equal(body.url, saved.url);
    assert.match(body.error_message, /伪正文已清理/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("legacy URL-shaped tags are cleaned when the app starts", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jiancang-tag-repair-"));
  const store = new BookmarkStore(path.join(temp, "bookmarks.db"));
  const saved = store.upsert({
    url: "https://mp.weixin.qq.com/s/tag-repair",
    normalized_url: "https://mp.weixin.qq.com/s/tag-repair",
    title: "微信文章",
    markdown: "正文",
    excerpt: "摘要",
    tags: ["微信", "https://mp.weixin.qq.com/s/tag-repair"],
    status: "ready",
    error_message: ""
  });
  const server = createApp({
    store,
    fetchArticle: async () => { throw new Error("not used"); }
  }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const { body } = await json(base, `/api/bookmarks/${saved.id}`);
    assert.deepEqual(body.tags, ["微信"]);
    assert.deepEqual((await json(base, "/api/tags")).body, [{ tag: "微信", count: 1 }]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("X media endpoint serves allowlisted images and rejects arbitrary URLs", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jiancang-x-media-"));
  const store = new BookmarkStore(path.join(temp, "bookmarks.db"));
  const requested = [];
  const server = createApp({
    store,
    fetchArticle: async () => { throw new Error("not used"); },
    fetchXMedia: async (url) => {
      requested.push(url);
      if (!url.startsWith("https://pbs.twimg.com/media/")) {
        const error = new Error("X 图片代理只允许 pbs.twimg.com/media/ 地址");
        error.status = 400;
        throw error;
      }
      return { body: Buffer.from([0xff, 0xd8, 0xff]), contentType: "image/jpeg" };
    }
  }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const imageUrl = encodeURIComponent("https://pbs.twimg.com/media/example.jpg");
    const image = await fetch(`${base}/api/media/x?url=${imageUrl}`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/jpeg");
    assert.deepEqual([...new Uint8Array(await image.arrayBuffer())], [0xff, 0xd8, 0xff]);

    const rejected = await fetch(
      `${base}/api/media/x?url=${encodeURIComponent("https://example.com/private.jpg")}`
    );
    assert.equal(rejected.status, 400);
    assert.deepEqual(requested, [
      "https://pbs.twimg.com/media/example.jpg",
      "https://example.com/private.jpg"
    ]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("browser import replaces a failed WeChat record with visible article content", async () => {
  await withServer(async ({ base, store }) => {
    const failed = store.upsert({
      url: "https://mp.weixin.qq.com/s/browser-import",
      normalized_url: "https://mp.weixin.qq.com/s/browser-import",
      title: "mp.weixin.qq.com",
      markdown: "",
      excerpt: "",
      tags: [],
      status: "error",
      error_message: "网站要求验证"
    });
    const imported = await json(base, "/api/browser-import", {
      method: "POST",
      body: JSON.stringify({
        url: failed.url,
        title: "从浏览器导入的微信文章",
        tags: "微信, 浏览器",
        text: "这是浏览器中已经显示并由用户主动收藏的完整正文内容。",
        html: "<h1>从浏览器导入的微信文章</h1><p>这是浏览器中已经显示并由用户主动收藏的完整正文内容。</p>"
      })
    });
    assert.equal(imported.response.status, 201);
    assert.equal(imported.body.id, failed.id);
    assert.equal(imported.body.status, "ready");
    assert.equal(imported.body.error_message, "");
    assert.match(imported.body.markdown, /完整正文内容/);
    assert.deepEqual(imported.body.tags, ["微信", "浏览器"]);
  });
});

test("SQLite data remains after store restart", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jiancang-persist-"));
  const dbPath = path.join(temp, "bookmarks.db");
  const first = new BookmarkStore(dbPath);
  const saved = first.upsert({
    url: "https://example.com/persist",
    normalized_url: "https://example.com/persist",
    title: "持久化测试",
    markdown: "重启后仍在",
    excerpt: "",
    tags: ["测试"],
    status: "ready",
    error_message: ""
  });
  first.close();
  const second = new BookmarkStore(dbPath);
  assert.equal(second.get(saved.id).markdown, "重启后仍在");
  second.close();
  fs.rmSync(temp, { recursive: true, force: true });
});
