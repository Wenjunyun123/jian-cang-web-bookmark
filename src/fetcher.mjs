import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";
import { HttpsProxyAgent } from "https-proxy-agent";
import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";
import { normalizeUrl } from "./utils.mjs";

const DEFAULTS = {
  timeoutMs: 10_000,
  maxBytes: 2 * 1024 * 1024,
  maxRedirects: 5
};

const ACCESS_INTERRUPTION_MESSAGE =
  "目标网站返回了验证或访问限制页面，未保存为正文。请直接打开原文阅读，或手工编辑 Markdown；简藏不会绕过站点验证。";

export function isAccessInterruptionText(text, url = "") {
  const normalized = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!normalized) return false;

  const hostname = (() => {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();

  const wechatChallenge =
    (hostname === "mp.weixin.qq.com" || /去验证|微信公众平台/.test(normalized)) &&
    /环境异常|完成验证后即可继续访问|访问过于频繁|安全验证/.test(normalized);

  const genericChallenge = normalized.length < 5000 && [
    /verify you are human/,
    /checking if the site connection is secure/,
    /enable javascript and cookies to continue/,
    /just a moment\.\.\..*performing security verification/
  ].some((pattern) => pattern.test(normalized));

  return wechatChallenge || genericChallenge;
}

function accessInterruptionError() {
  const error = new Error(ACCESS_INTERRUPTION_MESSAGE);
  error.code = "ACCESS_INTERRUPTION";
  return error;
}

export function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (net.isIPv6(address)) {
    const value = address.toLowerCase().split("%")[0];
    if (value.startsWith("::ffff:") && net.isIPv4(value.slice(7))) {
      return isPrivateAddress(value.slice(7));
    }
    return value === "::" || value === "::1" || value.startsWith("fc") ||
      value.startsWith("fd") || /^fe[89ab]/.test(value);
  }
  return true;
}

export async function resolvePublicTarget(url, lookup = dns.lookup) {
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new Error("安全策略禁止访问本机或内网地址");
  }
  const records = await lookup(hostname, { all: true, verbatim: true });
  if (!records.length || records.some(({ address }) => isPrivateAddress(address))) {
    throw new Error("安全策略禁止访问本机或内网地址");
  }
  return records[0];
}

function decodeStream(stream, encoding) {
  if (encoding === "gzip") return stream.pipe(zlib.createGunzip());
  if (encoding === "deflate") return stream.pipe(zlib.createInflate());
  if (encoding === "br") return stream.pipe(zlib.createBrotliDecompress());
  return stream;
}

function isTrustedPlatformApiHost(hostname) {
  return [
    "publish.twitter.com",
    "publish.x.com",
    "cdn.syndication.twimg.com",
    "pbs.twimg.com",
    "r.jina.ai"
  ].includes(
    String(hostname).toLowerCase()
  );
}

async function requestResource(
  url,
  options,
  acceptedType,
  redirects = 0,
  extraHeaders = {},
  trustedApiProxy = ""
) {
  if (redirects > options.maxRedirects) throw new Error("重定向次数过多");
  const target = new URL(normalizeUrl(url));
  const resolved = await resolvePublicTarget(target, options.lookup);
  const client = target.protocol === "https:" ? https : http;

  return new Promise((resolve, reject) => {
    const request = client.get(target, {
      headers: {
        "user-agent": "JianCang/1.0 (+local bookmark reader)",
        "accept": "text/html,application/xhtml+xml",
        "accept-encoding": "gzip, deflate, br",
        ...extraHeaders
      },
      lookup: (_hostname, lookupOptions, callback) => {
        if (lookupOptions?.all) {
          callback(null, [resolved]);
        } else {
          callback(null, resolved.address, resolved.family);
        }
      },
      servername: target.hostname,
      timeout: options.timeoutMs,
      ...(trustedApiProxy
        ? { agent: new HttpsProxyAgent(trustedApiProxy), lookup: undefined }
        : {})
    }, async (response) => {
      try {
        const status = response.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          response.resume();
          const next = new URL(response.headers.location, target).toString();
          const nextUrl = new URL(next);
          resolve(await requestResource(
            next,
            options,
            acceptedType,
            redirects + 1,
            nextUrl.origin === target.origin ? extraHeaders : {},
            isTrustedPlatformApiHost(nextUrl.hostname) ? trustedApiProxy : ""
          ));
          return;
        }
        if (status < 200 || status >= 300) {
          response.resume();
          reject(new Error(`网页返回 HTTP ${status}`));
          return;
        }
        const contentType = String(response.headers["content-type"] || "");
        if (!acceptedType.test(contentType)) {
          response.resume();
          reject(new Error(`目标返回了不支持的内容类型：${contentType || "未知"}`));
          return;
        }
        const announced = Number(response.headers["content-length"] || 0);
        if (announced > options.maxBytes) {
          response.resume();
          reject(new Error("网页内容超过大小限制"));
          return;
        }
        const stream = decodeStream(response, response.headers["content-encoding"]);
        const chunks = [];
        let size = 0;
        for await (const chunk of stream) {
          size += chunk.length;
          if (size > options.maxBytes) {
            request.destroy();
            reject(new Error("网页内容超过大小限制"));
            return;
          }
          chunks.push(chunk);
        }
        resolve({
          body: Buffer.concat(chunks),
          contentType,
          finalUrl: target.toString()
        });
      } catch (error) {
        reject(error);
      }
    });
    request.on("timeout", () => request.destroy(new Error("抓取超时")));
    request.on("error", reject);
  });
}

async function requestHtml(url, options) {
  const result = await requestResource(
    url,
    options,
    /text\/html|application\/xhtml\+xml/i
  );
  return { html: result.body.toString("utf8"), finalUrl: result.finalUrl };
}

async function requestJson(url, options) {
  const result = await requestResource(
    url,
    options,
    /application\/json|text\/json/i,
    0,
    {},
    options.platformApiProxy
  );
  try {
    return JSON.parse(result.body.toString("utf8"));
  } catch {
    throw new Error("平台接口返回了无效 JSON");
  }
}

async function requestText(url, options, extraHeaders = {}) {
  const result = await requestResource(
    url,
    options,
    /text\/plain|text\/markdown|application\/octet-stream/i,
    0,
    extraHeaders,
    options.platformApiProxy
  );
  return result.body.toString("utf8");
}

function createTurndown() {
  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-"
  });
  turndown.remove(["script", "style", "noscript", "iframe", "form"]);
  return turndown;
}

function metaContent(document, ...selectors) {
  for (const selector of selectors) {
    const value = document.querySelector(selector)?.getAttribute("content")?.trim();
    if (value) return value;
  }
  return "";
}

function structuredArticle(document) {
  const candidates = [];
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    const types = [value["@type"]].flat().filter(Boolean);
    if (types.some((type) =>
      ["Article", "NewsArticle", "BlogPosting", "Report", "SocialMediaPosting"].includes(type))) {
      candidates.push(value);
    }
    if (value["@graph"]) visit(value["@graph"]);
  };

  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      visit(JSON.parse(script.textContent));
    } catch {
      // Ignore malformed publisher metadata and continue with other strategies.
    }
  }

  return candidates.sort((a, b) =>
    String(b.articleBody || b.text || "").length -
    String(a.articleBody || a.text || "").length
  )[0];
}

function fallbackArticle(document, url) {
  const structured = structuredArticle(document);
  const structuredBody = String(structured?.articleBody || structured?.text || "").trim();
  const title = String(
    structured?.headline ||
    structured?.name ||
    metaContent(document, 'meta[property="og:title"]', 'meta[name="twitter:title"]') ||
    document.title ||
    new URL(url).hostname
  ).trim();

  if (structuredBody.length >= 40) {
    return {
      title,
      markdown: structuredBody.replace(/\n{3,}/g, "\n\n"),
      excerpt: String(structured?.description || structuredBody)
        .replace(/\s+/g, " ").trim().slice(0, 240)
    };
  }

  const contentNode = document.querySelector(
    "article, main article, [itemprop='articleBody'], .article-content, .post-content, .entry-content"
  );
  if (contentNode) {
    const markdown = createTurndown().turndown(contentNode.innerHTML).trim();
    if (markdown.length >= 40) {
      return {
        title,
        markdown,
        excerpt: contentNode.textContent.replace(/\s+/g, " ").trim().slice(0, 240)
      };
    }
  }

  const description = String(
    structured?.description ||
    metaContent(
      document,
      'meta[property="og:description"]',
      'meta[name="twitter:description"]',
      'meta[name="description"]'
    )
  ).trim();
  if (description.length >= 30) {
    return {
      title,
      markdown: `> 此页面只公开了摘要，以下内容来自页面元数据。\n\n${description}`,
      excerpt: description.replace(/\s+/g, " ").slice(0, 240)
    };
  }
  return undefined;
}

export function extractArticle(html, url) {
  const dom = new JSDOM(html, { url });
  const documentTitle = dom.window.document.title.trim();
  const pageText = dom.window.document.body?.textContent || "";
  if (isAccessInterruptionText(`${documentTitle}\n${pageText}`, url)) {
    throw accessInterruptionError();
  }
  const article = new Readability(dom.window.document.cloneNode(true)).parse();
  if (article?.content) {
    const markdown = createTurndown().turndown(article.content).trim();
    if (markdown) {
      return {
        title: article.title?.trim() || documentTitle || new URL(url).hostname,
        markdown,
        excerpt: (article.excerpt || article.textContent || "")
          .replace(/\s+/g, " ").trim().slice(0, 240)
      };
    }
  }
  const fallback = fallbackArticle(dom.window.document, url);
  if (fallback) return fallback;
  throw new Error("未能识别网页正文或公开摘要");
}

export function extractBrowserImport({ html = "", text = "", title = "", url }) {
  const sourceUrl = normalizeUrl(url);
  const rawText = String(text || "").trim();
  const rawHtml = String(html || "").trim();
  if (!rawHtml && !rawText) {
    throw new Error("浏览器页面中没有可导入的正文");
  }
  if (isAccessInterruptionText(`${title}\n${rawText}`, sourceUrl)) {
    throw accessInterruptionError();
  }

  let markdown = "";
  if (rawHtml) {
    const dom = new JSDOM(`<article>${rawHtml}</article>`, { url: sourceUrl });
    const article = dom.window.document.querySelector("article");
    article.querySelectorAll(
      "script, style, noscript, iframe, frame, object, embed, form, button, nav, canvas, video, audio"
    ).forEach((node) => node.remove());
    for (const element of article.querySelectorAll("*")) {
      for (const attribute of [...element.attributes]) {
        if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
      }
    }
    markdown = createTurndown().turndown(article.innerHTML).trim();
  }
  if (!markdown && rawText) markdown = rawText;
  if (markdown.replace(/\s+/g, "").length < 20) {
    throw new Error("浏览器页面正文过短，无法确认是有效文章");
  }

  const cleanText = (rawText || markdown)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~\-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return {
    title: String(title || "").trim() || new URL(sourceUrl).hostname,
    markdown,
    excerpt: cleanText.slice(0, 240),
    finalUrl: sourceUrl
  };
}

function isXPost(url) {
  const target = new URL(url);
  return ["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(
    target.hostname.toLowerCase()
  ) && /^\/[^/]+\/status\/\d+/.test(target.pathname);
}

function xStatusId(url) {
  return new URL(url).pathname.match(/\/status\/(\d+)/)?.[1] || "";
}

export function xSyndicationToken(id) {
  return ((Number(id) / 1e15) * Math.PI)
    .toString(36)
    .replace(/(0+|\.)/g, "");
}

function nestedArticleTitle(payload) {
  const root = payload?.article;
  if (!root || typeof root !== "object") return "";
  const queue = [root];
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== "object") continue;
    if (typeof value.title === "string" && value.title.trim()) {
      return value.title.trim();
    }
    queue.push(...Object.values(value).filter((child) => child && typeof child === "object"));
  }
  return "";
}

function xTitleFromText(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const title = lines[0] || "X 帖文";
  return title.length > 72 ? `${title.slice(0, 72).trim()}…` : title;
}

function localXMediaUrl(remoteUrl) {
  const base = process.env.PUBLIC_BASE_URL ||
    `http://127.0.0.1:${process.env.PORT || 3000}`;
  const endpoint = new URL("/api/media/x", base);
  endpoint.searchParams.set("url", remoteUrl);
  return endpoint.toString();
}

export function extractXEmbed(payload, url, syndication = {}) {
  if (!payload?.html) throw new Error("X 未返回公开帖文内容");

  const dom = new JSDOM(payload.html, { url });
  const blockquote = dom.window.document.querySelector("blockquote");
  const post = blockquote?.querySelector("p") || blockquote;
  const expandedUrls = new Map(
    (syndication.entities?.urls || [])
      .filter((item) => item?.url && item?.expanded_url)
      .map((item) => [item.url, item.expanded_url])
  );
  const mediaLinks = new Set(
    (syndication.mediaDetails || [])
      .map((item) => item?.url)
      .filter(Boolean)
  );
  if (post) {
    for (const anchor of post.querySelectorAll("a[href]")) {
      const href = anchor.getAttribute("href");
      if (mediaLinks.has(href) || /pic\.(?:twitter|x)\.com\//i.test(anchor.textContent)) {
        anchor.remove();
        continue;
      }
      const expanded = expandedUrls.get(href);
      if (expanded) {
        anchor.setAttribute("href", expanded);
        anchor.textContent = expanded;
      }
    }
  }
  const bodyMarkdown = post
    ? createTurndown().turndown(post.innerHTML).trim()
    : "";
  const photos = (syndication.mediaDetails || [])
    .filter((item) => item?.type === "photo" && item?.media_url_https)
    .map((item, index) =>
      `![X 图片 ${index + 1}](${localXMediaUrl(item.media_url_https)})`
    );
  const markdown = [bodyMarkdown, ...photos].filter(Boolean).join("\n\n");
  if (!markdown) throw new Error("X 公开帖文内容为空");

  const text = String(syndication.text || post?.textContent || "").trim();
  const displayText = String(post?.textContent || text)
    .replace(/\s+/g, " ")
    .trim();
  return {
    title: nestedArticleTitle(syndication) || xTitleFromText(text),
    markdown,
    excerpt: displayText.slice(0, 240),
    finalUrl: url
  };
}

async function fetchXPost(url, options) {
  const endpoint = new URL("https://publish.twitter.com/oembed");
  endpoint.searchParams.set("url", url);
  endpoint.searchParams.set("omit_script", "true");
  endpoint.searchParams.set("dnt", "true");
  const payload = await requestJson(endpoint.toString(), options);
  let syndication = {};
  const id = xStatusId(url);
  if (id) {
    const syndicationEndpoint = new URL("https://cdn.syndication.twimg.com/tweet-result");
    syndicationEndpoint.searchParams.set("id", id);
    syndicationEndpoint.searchParams.set("lang", "zh-cn");
    syndicationEndpoint.searchParams.set("token", xSyndicationToken(id));
    try {
      syndication = await requestJson(syndicationEndpoint.toString(), options);
    } catch {
      // X oEmbed still provides a useful text-only fallback.
    }
  }
  return extractXEmbed(payload, url, syndication);
}

export async function fetchXMedia(url, overrides = {}) {
  let target;
  try {
    target = new URL(String(url || ""));
  } catch {
    const error = new Error("X 图片地址无效");
    error.status = 400;
    throw error;
  }
  if (
    target.protocol !== "https:" ||
    target.hostname.toLowerCase() !== "pbs.twimg.com" ||
    !target.pathname.startsWith("/media/")
  ) {
    const error = new Error("X 图片代理只允许 pbs.twimg.com/media/ 地址");
    error.status = 400;
    throw error;
  }
  const options = {
    ...DEFAULTS,
    maxBytes: 8 * 1024 * 1024,
    lookup: dns.lookup,
    platformApiProxy: process.env.PLATFORM_API_PROXY || "",
    ...overrides
  };
  const result = await requestResource(
    target.toString(),
    options,
    /^image\/(?:jpeg|png|webp|gif)/i,
    0,
    { accept: "image/avif,image/webp,image/png,image/jpeg,image/gif" },
    options.platformApiProxy
  );
  return { body: result.body, contentType: result.contentType };
}

export function parseJinaReader(markdown, originalUrl) {
  const source = String(markdown || "").trim();
  if (!source) throw new Error("Jina Reader 返回了空内容");
  if (isAccessInterruptionText(source, originalUrl)) {
    throw accessInterruptionError();
  }

  const title = source.match(/^Title:\s*(.+)$/mi)?.[1]?.trim() ||
    new URL(originalUrl).hostname;
  const marker = /^Markdown Content:\s*$/mi;
  const markerMatch = marker.exec(source);
  const content = markerMatch
    ? source.slice(markerMatch.index + markerMatch[0].length).trim()
    : source;
  if (content.replace(/[#>*_`\-\s]/g, "").length < 30) {
    throw new Error("Jina Reader 未返回足够的文章正文");
  }
  return {
    title,
    markdown: content,
    excerpt: content
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[#>*_`~\-]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240),
    finalUrl: originalUrl
  };
}

async function fetchWithJinaReader(url, options) {
  const original = new URL(normalizeUrl(url));
  await resolvePublicTarget(original, options.lookup);
  const endpoint = `https://r.jina.ai/${original.toString()}`;
  const headers = {
    accept: "text/markdown",
    "x-return-format": "markdown"
  };
  if (options.jinaApiKey) {
    headers.authorization = `Bearer ${options.jinaApiKey}`;
  }
  const markdown = await requestText(endpoint, options, headers);
  return parseJinaReader(markdown, original.toString());
}

export async function fetchArticle(url, overrides = {}) {
  const options = {
    ...DEFAULTS,
    lookup: dns.lookup,
    readerFallback: process.env.READER_FALLBACK ?? "off",
    jinaApiKey: process.env.JINA_API_KEY || "",
    platformApiProxy: process.env.PLATFORM_API_PROXY || "",
    ...overrides
  };
  let primaryError;
  try {
    if (isXPost(url)) return await fetchXPost(url, options);
    const result = await requestHtml(url, options);
    return { ...extractArticle(result.html, result.finalUrl), finalUrl: result.finalUrl };
  } catch (error) {
    primaryError = error;
  }

  if (String(options.readerFallback).toLowerCase() !== "jina") {
    throw primaryError;
  }
  try {
    return await fetchWithJinaReader(url, options);
  } catch (fallbackError) {
    if (primaryError?.code === "ACCESS_INTERRUPTION") throw primaryError;
    const error = new Error(
      `本地解析失败（${primaryError.message}）；Jina Reader 回退也失败（${fallbackError.message}）`
    );
    error.code = fallbackError.code || primaryError.code;
    throw error;
  }
}
