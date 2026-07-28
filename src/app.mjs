import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeUrl, parseTags, safeFilename, markdownDocument } from "./utils.mjs";
import {
  fetchArticle as defaultFetchArticle,
  fetchXMedia as defaultFetchXMedia,
  extractBrowserImport,
  isAccessInterruptionText
} from "./fetcher.mjs";

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");

function serialize(row) {
  return row ? { ...row, tags: JSON.parse(row.tags_json || "[]") } : row;
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function repairLegacyInterruptionRecords(store) {
  for (const item of store.list()) {
    if (item.status === "ready" && isAccessInterruptionText(item.markdown, item.url)) {
      store.update(item.id, {
        markdown: "",
        excerpt: "",
        status: "error",
        error_message:
          "此前抓取到的是网站验证或访问限制页面，伪正文已清理。请打开原文阅读或手工编辑 Markdown。"
      });
    }
  }
}

function repairInvalidTags(store) {
  for (const item of store.list()) {
    let currentTags;
    try {
      currentTags = JSON.parse(item.tags_json || "[]");
    } catch {
      currentTags = [];
    }
    const tags = parseTags(currentTags);
    if (JSON.stringify(tags) !== JSON.stringify(currentTags)) {
      store.update(item.id, { tags });
    }
  }
}

export function createApp({
  store,
  fetchArticle = defaultFetchArticle,
  fetchXMedia = defaultFetchXMedia
}) {
  repairLegacyInterruptionRecords(store);
  repairInvalidTags(store);
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "3mb" }));
  app.use(express.static(publicDir));

  app.get("/api/bookmarks", (req, res) => {
    res.json(store.list({ q: String(req.query.q || ""), tag: String(req.query.tag || "") }).map(serialize));
  });

  app.get("/api/tags", (_req, res) => res.json(store.tags()));

  app.get("/api/media/x", asyncRoute(async (req, res) => {
    const image = await fetchXMedia(String(req.query.url || ""));
    res.setHeader("Content-Type", image.contentType);
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(image.body);
  }));

  app.get("/api/bookmarks/:id", (req, res) => {
    const item = store.get(Number(req.params.id));
    if (!item) return res.status(404).json({ error: "收藏不存在" });
    res.json(serialize(item));
  });

  app.post("/api/bookmarks", asyncRoute(async (req, res) => {
    const url = String(req.body.url || "").trim();
    const normalizedUrl = normalizeUrl(url);
    const tags = parseTags(req.body.tags);
    let content;
    try {
      content = await fetchArticle(normalizedUrl);
      content.status = "ready";
      content.error_message = "";
    } catch (error) {
      content = {
        title: req.body.title || new URL(normalizedUrl).hostname,
        markdown: String(req.body.markdown || ""),
        excerpt: "",
        status: "error",
        error_message: error.message || "抓取失败"
      };
    }
    const item = store.upsert({
      url,
      normalized_url: normalizedUrl,
      tags,
      ...content
    });
    res.status(201).json(serialize(item));
  }));

  app.post("/api/browser-import", (req, res) => {
    const url = String(req.body.url || "").trim();
    const normalizedUrl = normalizeUrl(url);
    const content = extractBrowserImport({
      url: normalizedUrl,
      title: req.body.title,
      html: req.body.html,
      text: req.body.text
    });
    const item = store.upsert({
      url,
      normalized_url: normalizedUrl,
      title: content.title,
      markdown: content.markdown,
      excerpt: content.excerpt,
      tags: parseTags(req.body.tags),
      status: "ready",
      error_message: ""
    });
    res.status(201).json(serialize(item));
  });

  app.put("/api/bookmarks/:id", (req, res) => {
    const changes = {};
    if ("title" in req.body) changes.title = String(req.body.title).trim();
    if ("markdown" in req.body) changes.markdown = String(req.body.markdown);
    if ("tags" in req.body) changes.tags = parseTags(req.body.tags);
    const item = store.update(Number(req.params.id), changes);
    if (!item) return res.status(404).json({ error: "收藏不存在" });
    res.json(serialize(item));
  });

  app.post("/api/bookmarks/:id/refetch", asyncRoute(async (req, res) => {
    const current = store.get(Number(req.params.id));
    if (!current) return res.status(404).json({ error: "收藏不存在" });
    try {
      const content = await fetchArticle(current.normalized_url);
      const item = store.update(current.id, {
        ...content,
        status: "ready",
        error_message: ""
      });
      res.json(serialize(item));
    } catch (error) {
      const discardBlockedPage =
        error.code === "ACCESS_INTERRUPTION" &&
        isAccessInterruptionText(current.markdown, current.url);
      const item = store.update(current.id, {
        ...(discardBlockedPage ? { markdown: "", excerpt: "" } : {}),
        status: "error",
        error_message: error.message || "抓取失败"
      });
      res.status(422).json(serialize(item));
    }
  }));

  app.delete("/api/bookmarks/:id", (req, res) => {
    if (!store.remove(Number(req.params.id))) {
      return res.status(404).json({ error: "收藏不存在" });
    }
    res.status(204).end();
  });

  app.get("/api/bookmarks/:id/download", (req, res) => {
    const item = store.get(Number(req.params.id));
    if (!item) return res.status(404).json({ error: "收藏不存在" });
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(safeFilename(item.title, item.id))}`);
    res.send(markdownDocument(item));
  });

  app.use("/api", (_req, res) => res.status(404).json({ error: "接口不存在" }));
  app.use((error, _req, res, _next) => {
    const status = error.status ||
      (error instanceof TypeError || /只支持/.test(error.message) ? 400 : 500);
    res.status(status).json({ error: error.message || "服务器内部错误" });
  });
  return app;
}
