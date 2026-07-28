import test from "node:test";
import assert from "node:assert/strict";
import { normalizeUrl, parseTags, safeFilename, markdownDocument } from "../src/utils.mjs";

test("normalizeUrl removes fragments and normalizes default ports", () => {
  assert.equal(
    normalizeUrl("HTTPS://Example.COM:443/article#section"),
    "https://example.com/article"
  );
});

test("normalizeUrl rejects unsupported protocols", () => {
  assert.throws(() => normalizeUrl("file:///etc/passwd"), /只支持/);
});

test("tags are trimmed and deduplicated", () => {
  assert.deepEqual(parseTags(" 阅读,产品，阅读, "), ["阅读", "产品"]);
});

test("URL-shaped and excessively long values are not accepted as tags", () => {
  assert.deepEqual(
    parseTags([
      "微信",
      "https://mp.weixin.qq.com/s/example",
      "www.example.com/article",
      "x".repeat(41)
    ]),
    ["微信"]
  );
});

test("download filename and markdown metadata are safe", () => {
  assert.equal(safeFilename('A:B? "note"', 7), "A-B- -note--7.md");
  const output = markdownDocument({
    id: 7,
    url: "https://example.com",
    title: "示例",
    tags_json: '["阅读"]',
    created_at: "2026-07-28T00:00:00.000Z",
    markdown: "正文"
  });
  assert.match(output, /source: "https:\/\/example.com"/);
  assert.match(output, /tags: \["阅读"\]/);
  assert.match(output, /正文/);
});
