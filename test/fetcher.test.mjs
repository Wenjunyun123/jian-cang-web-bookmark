import test from "node:test";
import assert from "node:assert/strict";
import {
  extractArticle,
  extractBrowserImport,
  extractXEmbed,
  fetchXMedia,
  isAccessInterruptionText,
  isPrivateAddress,
  parseJinaReader,
  resolvePublicTarget,
  xSyndicationToken
} from "../src/fetcher.mjs";

test("private IPv4 and IPv6 ranges are blocked", () => {
  for (const address of [
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "::1", "fd00::1",
    "::ffff:127.0.0.1", "::ffff:172.16.0.1"
  ]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  assert.equal(isPrivateAddress("93.184.216.34"), false);
  assert.equal(isPrivateAddress("2606:2800:220:1:248:1893:25c8:1946"), false);
});

test("DNS results containing private targets are rejected", async () => {
  const lookup = async () => [
    { address: "93.184.216.34", family: 4 },
    { address: "127.0.0.1", family: 4 }
  ];
  await assert.rejects(
    resolvePublicTarget(new URL("https://example.com"), lookup),
    /内网地址/
  );
});

test("readability extracts the article and converts it to Markdown", () => {
  const html = `<!doctype html><html><head><title>页面标题</title></head><body>
    <main><article><h1>一篇测试文章</h1>
    <p>这是足够清楚的文章正文，用来验证正文提取和 Markdown 转换。</p>
    <h2>第二部分</h2><p><strong>重点内容</strong>应该被保留。</p>
    </article></main></body></html>`;
  const result = extractArticle(html, "https://example.com/article");
  assert.match(result.title, /测试文章|页面标题/);
  assert.match(result.markdown, /这是足够清楚的文章正文/);
  assert.match(result.markdown, /\*\*重点内容\*\*/);
});

test("WeChat verification pages are rejected instead of becoming Markdown", () => {
  const html = `<!doctype html><html><head><title>mp.weixin.qq.com</title></head>
    <body><main><h2>环境异常</h2><p>当前环境异常，完成验证后即可继续访问。</p>
    <a href="/verify">去验证</a></main></body></html>`;

  assert.equal(
    isAccessInterruptionText("## 环境异常\n\n当前环境异常，完成验证后即可继续访问。\n\n去验证",
      "https://mp.weixin.qq.com/s/example"),
    true
  );
  assert.throws(
    () => extractArticle(html, "https://mp.weixin.qq.com/s/example"),
    (error) => error.code === "ACCESS_INTERRUPTION" && /未保存为正文/.test(error.message)
  );
});

test("normal articles mentioning verification are not false positives", () => {
  assert.equal(
    isAccessInterruptionText(
      "本文介绍登录安全验证的设计原则、实现过程和常见问题。",
      "https://example.com/security-article"
    ),
    false
  );
});

test("JSON-LD articleBody is used when Readability cannot identify a layout", () => {
  const html = `<!doctype html><html><head><title>应用壳</title>
    <script type="application/ld+json">{
      "@context":"https://schema.org",
      "@type":"NewsArticle",
      "headline":"结构化新闻标题",
      "description":"结构化摘要",
      "articleBody":"这是由 JSON-LD 提供的完整文章正文，适用于正文由前端组件渲染但元数据完整的网站。"
    }</script></head><body><div id="app"></div></body></html>`;
  const result = extractArticle(html, "https://news.example.com/story");
  assert.equal(result.title, "结构化新闻标题");
  assert.match(result.markdown, /JSON-LD 提供的完整文章正文/);
});

test("OpenGraph description is retained as an explicitly labeled summary", () => {
  const html = `<!doctype html><html><head>
    <meta property="og:title" content="动态平台文章">
    <meta property="og:description" content="这是平台公开提供的文章摘要，正文不可见时仍可保留可搜索的信息。">
    </head><body><div id="root"></div></body></html>`;
  const result = extractArticle(html, "https://social.example.com/article/1");
  assert.equal(result.title, "动态平台文章");
  assert.match(result.markdown, /只公开了摘要/);
  assert.match(result.markdown, /可搜索的信息/);
});

test("X embed uses post text as its title and restores photos and expanded links", () => {
  const result = extractXEmbed({
    author_name: "Example Author",
    html: `<blockquote class="twitter-tweet"><p>Public post with
      <a href="https://t.co/article">an article</a>
      <a href="https://t.co/photo">pic.twitter.com/photo</a>.</p>
      &mdash; Example Author</blockquote>`
  }, "https://x.com/example/status/123", {
    text: "Public post with an article",
    entities: {
      urls: [{
        url: "https://t.co/article",
        expanded_url: "https://example.com/article"
      }]
    },
    mediaDetails: [{
      type: "photo",
      url: "https://t.co/photo",
      media_url_https: "https://pbs.twimg.com/media/example.jpg"
    }]
  });
  assert.equal(result.title, "Public post with an article");
  assert.match(result.markdown, /Public post/);
  assert.match(result.markdown, /\[https:\/\/example.com\/article\]\(https:\/\/example.com\/article\)/);
  assert.match(
    result.markdown,
    /!\[X 图片 1\]\(http:\/\/127\.0\.0\.1:3000\/api\/media\/x\?url=https%3A%2F%2Fpbs\.twimg\.com%2Fmedia%2Fexample\.jpg\)/
  );
  assert.doesNotMatch(result.markdown, /pic\.twitter\.com|t\.co\/photo/);
  assert.doesNotMatch(result.excerpt, /pic\.twitter\.com|t\.co\/photo/);
  assert.doesNotMatch(result.markdown, /<script/);
});

test("X Article metadata title takes priority over the post text", () => {
  const result = extractXEmbed({
    html: `<blockquote><p>Read my new long-form article</p></blockquote>`
  }, "https://x.com/example/status/123", {
    text: "Read my new long-form article",
    article: {
      article_results: {
        result: { title: "The real X Article title" }
      }
    }
  });
  assert.equal(result.title, "The real X Article title");
});

test("X syndication token matches the public embed token algorithm", () => {
  assert.equal(xSyndicationToken("2074354974444933418"), "51sqmuoi6");
});

test("X media fetcher rejects non-X and non-media targets before requesting them", async () => {
  await assert.rejects(
    fetchXMedia("https://example.com/private.jpg"),
    (error) => error.status === 400 && /pbs\.twimg\.com\/media/.test(error.message)
  );
  await assert.rejects(
    fetchXMedia("https://pbs.twimg.com/profile_images/avatar.jpg"),
    (error) => error.status === 400 && /pbs\.twimg\.com\/media/.test(error.message)
  );
});

test("Jina Reader metadata is separated from article Markdown", () => {
  const result = parseJinaReader(`Title: 跨平台文章标题
URL Source: https://example.com/article
Published Time: 2026-07-28

Markdown Content:
# 跨平台文章标题

这是 Reader 回退返回的完整正文，可继续搜索、编辑和下载 Markdown。`,
  "https://example.com/article");
  assert.equal(result.title, "跨平台文章标题");
  assert.match(result.markdown, /^# 跨平台文章标题/);
  assert.doesNotMatch(result.markdown, /URL Source/);
});

test("Jina Reader challenge output is rejected", () => {
  assert.throws(
    () => parseJinaReader(
      "Title: 环境异常\n\nMarkdown Content:\n当前环境异常，完成验证后即可继续访问。去验证",
      "https://mp.weixin.qq.com/s/example"
    ),
    (error) => error.code === "ACCESS_INTERRUPTION"
  );
});

test("browser-rendered WeChat content converts to Markdown and removes active content", () => {
  const result = extractBrowserImport({
    url: "https://mp.weixin.qq.com/s/example",
    title: "浏览器中可见的微信文章",
    text: "这是用户浏览器中已经完成验证后显示的正文内容。",
    html: `<h1>浏览器中可见的微信文章</h1>
      <p>这是用户浏览器中已经完成验证后显示的正文内容。</p>
      <script>alert("not allowed")</script>
      <p><strong>重点段落</strong></p>`
  });
  assert.equal(result.title, "浏览器中可见的微信文章");
  assert.match(result.markdown, /用户浏览器中已经完成验证/);
  assert.match(result.markdown, /\*\*重点段落\*\*/);
  assert.doesNotMatch(result.markdown, /script|alert/);
});
