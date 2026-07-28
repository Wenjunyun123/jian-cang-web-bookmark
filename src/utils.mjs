export function normalizeUrl(input) {
  const url = new URL(String(input).trim());
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("只支持 http 或 https URL");
  }
  url.hash = "";
  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === "http:" && url.port === "80") ||
      (url.protocol === "https:" && url.port === "443")) {
    url.port = "";
  }
  if (url.pathname === "") url.pathname = "/";
  return url.toString();
}

export function parseTags(value) {
  const tags = Array.isArray(value)
    ? value
    : String(value ?? "").split(/[,，]/);
  return [...new Set(
    tags
      .map((tag) => String(tag).trim())
      .filter((tag) =>
        tag &&
        tag.length <= 40 &&
        !/^(?:https?:\/\/|www\.)/i.test(tag) &&
        !tag.includes("://")
      )
  )].slice(0, 20);
}

export function safeFilename(title, id) {
  const cleaned = String(title || "未命名收藏")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 80);
  return `${cleaned || "未命名收藏"}-${id}.md`;
}

export function markdownDocument(bookmark) {
  const tags = JSON.parse(bookmark.tags_json || "[]");
  const yamlString = (value) => JSON.stringify(String(value ?? ""));
  return [
    "---",
    `id: ${bookmark.id}`,
    `source: ${yamlString(bookmark.url)}`,
    `title: ${yamlString(bookmark.title)}`,
    `tags: [${tags.map(yamlString).join(", ")}]`,
    `saved_at: ${yamlString(bookmark.created_at)}`,
    "---",
    "",
    `# ${bookmark.title || "未命名收藏"}`,
    "",
    `> 来源：[${bookmark.url}](${bookmark.url})`,
    "",
    bookmark.markdown || "_暂无正文，可在简藏中手工编辑。_",
    ""
  ].join("\n");
}
