const collectButton = document.querySelector("#collect");
const openButton = document.querySelector("#open");
const status = document.querySelector("#status");
const tagsInput = document.querySelector("#tags");
let importedId;

function setStatus(message, kind = "") {
  status.textContent = message;
  status.className = kind;
}

function extractVisibleArticle() {
  const textLength = (element) =>
    (element?.innerText || element?.textContent || "").replace(/\s+/g, "").length;

  const candidates = [];
  const add = (selector) => {
    document.querySelectorAll(selector).forEach((element) => {
      if (textLength(element) >= 20 && !candidates.includes(element)) {
        candidates.push(element);
      }
    });
  };

  [
    "#js_content",
    "[data-testid='twitterArticleRichTextView']",
    "[itemprop='articleBody']",
    "article",
    ".article-content",
    ".article__content",
    ".post-content",
    ".entry-content",
    ".rich_media_content",
    "main"
  ].forEach(add);

  const preferredWechat = document.querySelector("#js_content");
  const content = preferredWechat || candidates.sort(
    (left, right) => textLength(right) - textLength(left)
  )[0];
  if (!content) {
    throw new Error("没有找到可识别的文章正文区域");
  }

  const clone = content.cloneNode(true);
  clone.querySelectorAll(
    "script, style, noscript, iframe, frame, object, embed, form, button, nav, canvas, video, audio"
  ).forEach((element) => element.remove());

  clone.querySelectorAll("*").forEach((element) => {
    [...element.attributes].forEach((attribute) => {
      if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
    });
    if (element.hasAttribute("href")) {
      try {
        element.setAttribute("href", new URL(element.getAttribute("href"), location.href).href);
      } catch {}
    }
    if (element.tagName === "IMG") {
      const source = element.getAttribute("data-src") ||
        element.getAttribute("data-original") ||
        element.getAttribute("src");
      if (source) {
        try {
          element.setAttribute("src", new URL(source, location.href).href);
        } catch {}
      }
      element.removeAttribute("srcset");
    }
  });

  const title = (
    document.querySelector("#activity-name")?.textContent ||
    document.querySelector("meta[property='og:title']")?.content ||
    document.querySelector("meta[name='twitter:title']")?.content ||
    document.querySelector("h1")?.textContent ||
    document.title
  ).trim();
  const text = (content.innerText || content.textContent || "").trim();
  if (text.replace(/\s+/g, "").length < 20) {
    throw new Error("识别到的正文过短");
  }
  return {
    url: location.href,
    title,
    html: clone.innerHTML,
    text
  };
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/i.test(tab.url || "")) {
    throw new Error("当前标签页不是可收藏的网页");
  }
  return tab;
}

collectButton.addEventListener("click", async () => {
  collectButton.disabled = true;
  openButton.hidden = true;
  setStatus("正在读取当前页面正文…");
  try {
    const tab = await activeTab();
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractVisibleArticle
    });
    result.tags = tagsInput.value;

    setStatus("正在写入本机简藏…");
    const response = await fetch("http://127.0.0.1:3000/api/browser-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(result)
    });
    const item = await response.json();
    if (!response.ok) throw new Error(item.error || "简藏导入失败");
    importedId = item.id;
    setStatus(`已收藏：${item.title}`, "success");
    openButton.hidden = false;
  } catch (error) {
    setStatus(
      `${error.message}。请确认文章在当前页面可见，并且简藏服务正在运行。`,
      "error"
    );
  } finally {
    collectButton.disabled = false;
  }
});

openButton.addEventListener("click", () => {
  if (!importedId) return;
  chrome.tabs.create({
    url: `http://127.0.0.1:3000/?bookmark=${encodeURIComponent(importedId)}`
  });
});
