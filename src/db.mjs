import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export class BookmarkStore {
  constructor(filePath) {
    fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL,
        normalized_url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL DEFAULT '',
        markdown TEXT NOT NULL DEFAULT '',
        excerpt TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'ready',
        error_message TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bookmarks_updated_at ON bookmarks(updated_at DESC);
    `);
  }

  close() {
    this.db.close();
  }

  upsert(data) {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO bookmarks
        (url, normalized_url, title, markdown, excerpt, tags_json, status, error_message, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(normalized_url) DO UPDATE SET
        url = excluded.url,
        title = excluded.title,
        markdown = excluded.markdown,
        excerpt = excluded.excerpt,
        tags_json = excluded.tags_json,
        status = excluded.status,
        error_message = excluded.error_message,
        updated_at = excluded.updated_at
    `).run(
      data.url, data.normalized_url, data.title || "", data.markdown || "",
      data.excerpt || "", JSON.stringify(data.tags || []), data.status || "ready",
      data.error_message || "", now, now
    );
    return this.getByNormalizedUrl(data.normalized_url);
  }

  get(id) {
    return this.db.prepare("SELECT * FROM bookmarks WHERE id = ?").get(id);
  }

  getByNormalizedUrl(url) {
    return this.db.prepare("SELECT * FROM bookmarks WHERE normalized_url = ?").get(url);
  }

  list({ q = "", tag = "" } = {}) {
    const needle = `%${q}%`;
    return this.db.prepare(`
      SELECT * FROM bookmarks
      WHERE (? = '' OR title LIKE ? OR markdown LIKE ? OR url LIKE ?)
        AND (? = '' OR EXISTS (
          SELECT 1 FROM json_each(bookmarks.tags_json) WHERE value = ?
        ))
      ORDER BY updated_at DESC, id DESC
    `).all(q, needle, needle, needle, tag, tag);
  }

  tags() {
    return this.db.prepare(`
      SELECT value AS tag, COUNT(*) AS count
      FROM bookmarks, json_each(bookmarks.tags_json)
      GROUP BY value ORDER BY count DESC, value ASC
    `).all();
  }

  update(id, changes) {
    const current = this.get(id);
    if (!current) return undefined;
    const next = {
      title: changes.title ?? current.title,
      markdown: changes.markdown ?? current.markdown,
      excerpt: changes.excerpt ?? current.excerpt,
      tags_json: changes.tags ? JSON.stringify(changes.tags) : current.tags_json,
      status: changes.status ?? current.status,
      error_message: changes.error_message ?? current.error_message
    };
    this.db.prepare(`
      UPDATE bookmarks SET title = ?, markdown = ?, excerpt = ?, tags_json = ?,
        status = ?, error_message = ?, updated_at = ? WHERE id = ?
    `).run(next.title, next.markdown, next.excerpt, next.tags_json,
      next.status, next.error_message, new Date().toISOString(), id);
    return this.get(id);
  }

  remove(id) {
    return this.db.prepare("DELETE FROM bookmarks WHERE id = ?").run(id).changes > 0;
  }
}
