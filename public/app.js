const state = {
  bookmarks: [],
  currentItem: null,
  query: "",
  tag: "",
  flash: ""
};

const $ = (selector) => document.querySelector(selector);
const views = {
  home: $("#home-view"),
  library: $("#library-view"),
  article: $("#article-view")
};

function asSentence(value) {
  const text = String(value || "").trim();
  return /[。！？.!?]$/.test(text) ? text : `${text}。`;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...options.headers },
    ...options
  });
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(data.error || data.error_message || "请求失败"), { data });
  }
  return data;
}

function routeFromHash() {
  const match = window.location.hash.match(/^#\/article\/(\d+)$/);
  if (match) return { name: "article", id: Number(match[1]) };
  if (window.location.hash === "#/library") return { name: "library" };
  return { name: "home" };
}

function showView(name) {
  document.body.dataset.view = name;
  for (const [viewName, element] of Object.entries(views)) {
    element.hidden = viewName !== name;
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

async function handleRoute() {
  const route = routeFromHash();
  showView(route.name);

  if (route.name === "home") {
    requestAnimationFrame(() => $("#url").focus());
    return;
  }

  if (route.name === "library") {
    await refreshLibrary();
    return;
  }

  await loadArticle(route.id);
}

async function refreshLibrary() {
  const params = new URLSearchParams();
  if (state.query) params.set("q", state.query);
  if (state.tag) params.set("tag", state.tag);

  const [bookmarks, tags] = await Promise.all([
    api(`/api/bookmarks?${params}`),
    api("/api/tags")
  ]);

  state.bookmarks = bookmarks;
  renderLibrary();
  renderTags(tags);
}

function renderLibrary() {
  const list = $("#bookmark-list");
  const empty = $("#empty-state");
  list.replaceChildren();
  empty.hidden = state.bookmarks.length > 0;
  $("#result-count").textContent = `${state.bookmarks.length} 条收藏`;

  if (state.flash) {
    $("#library-message").textContent = state.flash;
    state.flash = "";
  } else {
    $("#library-message").textContent = "";
  }

  const template = $("#bookmark-template");
  for (const item of state.bookmarks) {
    const row = template.content.firstElementChild.cloneNode(true);
    const host = new URL(item.url).hostname.replace(/^www\./, "");
    const date = new Date(item.updated_at).toLocaleDateString("zh-CN");
    const meta = [host, date, ...item.tags].filter(Boolean).join(" · ");

    row.querySelector(".bookmark-title").textContent = item.title || "未命名收藏";
    row.querySelector(".bookmark-excerpt").textContent =
      item.excerpt || item.error_message || "暂无摘要";
    row.querySelector(".bookmark-meta").textContent = meta;

    const status = row.querySelector(".bookmark-state");
    status.textContent = item.status === "error" ? "待补充正文" : "已收藏";
    status.classList.toggle("error", item.status === "error");

    row.addEventListener("click", () => {
      window.location.hash = `#/article/${item.id}`;
    });
    list.append(row);
  }
}

function renderTags(tags) {
  const container = $("#tag-filters");
  container.replaceChildren();
  $("#clear-filter").classList.toggle("active", !state.tag);

  for (const { tag, count } of tags) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `tag-filter${state.tag === tag ? " active" : ""}`;
    button.textContent = `${tag} ${count}`;
    button.addEventListener("click", async () => {
      state.tag = state.tag === tag ? "" : tag;
      await refreshLibrary();
    });
    container.append(button);
  }
}

async function loadArticle(id) {
  try {
    const item = await api(`/api/bookmarks/${id}`);
    state.currentItem = item;
    renderArticle(item);
  } catch (error) {
    state.currentItem = null;
    $("#article-title").textContent = "这条收藏不存在";
    $("#article-meta").textContent = "";
    $("#article-source").textContent = "";
    $("#article-markdown").textContent = error.message;
    setArticleMode("read");
  }
}

function renderArticle(item) {
  const host = new URL(item.url).hostname.replace(/^www\./, "");
  const date = new Date(item.updated_at).toLocaleDateString("zh-CN");
  const meta = [host, date, ...item.tags].filter(Boolean).join(" · ");

  $("#article-meta").textContent = meta;
  $("#article-title").textContent = item.title || "未命名收藏";
  $("#article-source").textContent = item.url;
  $("#article-source").href = item.url;
  $("#open-source").href = item.url;
  $("#download-markdown").href = `/api/bookmarks/${item.id}/download`;
  $("#article-markdown").textContent =
    item.markdown || item.excerpt || "这条收藏还没有正文，你可以切换到编辑模式补充。";

  $("#edit-title").value = item.title || "";
  $("#edit-tags").value = item.tags.join(", ");
  $("#edit-markdown").value = item.markdown || "";
  $("#saved-note").textContent = "";

  const status = $("#article-status");
  status.hidden = item.status !== "error";
  status.textContent = item.status === "error"
    ? `抓取失败：${asSentence(item.error_message)}链接已经保留，你可以编辑正文后保存。`
    : "";

  setArticleMode("read");
}

function setArticleMode(mode) {
  const reading = mode === "read";
  $("#reading-panel").hidden = !reading;
  $("#edit-form").hidden = reading;
  $("#read-tab").classList.toggle("active", reading);
  $("#edit-tab").classList.toggle("active", !reading);
  $("#read-tab").setAttribute("aria-selected", String(reading));
  $("#edit-tab").setAttribute("aria-selected", String(!reading));
}

$("#capture-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector("button");
  const message = $("#capture-message");
  const data = new FormData(form);

  submit.disabled = true;
  submit.textContent = "收藏中";
  message.textContent = "正在读取网页…";
  message.classList.remove("error");

  try {
    const item = await api("/api/bookmarks", {
      method: "POST",
      body: JSON.stringify({ url: data.get("url"), tags: "" })
    });
    state.flash = item.status === "ready"
      ? `已收藏：${item.title || "未命名收藏"}`
      : `链接已保留，正文抓取失败，可在文章页手工补充。`;
    form.reset();
    window.location.hash = "#/library";
  } catch (error) {
    message.textContent = error.message;
    message.classList.add("error");
  } finally {
    submit.disabled = false;
    submit.textContent = "收藏";
  }
});

let searchTimer;
$("#search").addEventListener("input", (event) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    state.query = event.target.value.trim();
    await refreshLibrary();
  }, 220);
});

$("#clear-filter").addEventListener("click", async () => {
  state.tag = "";
  await refreshLibrary();
});

$("#read-tab").addEventListener("click", () => setArticleMode("read"));
$("#edit-tab").addEventListener("click", () => setArticleMode("edit"));

$("#edit-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.currentItem) return;

  const form = event.currentTarget;
  const submit = form.querySelector("button");
  const data = new FormData(form);
  submit.disabled = true;
  $("#saved-note").textContent = "保存中…";

  try {
    const item = await api(`/api/bookmarks/${state.currentItem.id}`, {
      method: "PUT",
      body: JSON.stringify({
        title: data.get("title"),
        tags: data.get("tags"),
        markdown: data.get("markdown")
      })
    });
    state.currentItem = item;
    renderArticle(item);
    setArticleMode("edit");
    $("#saved-note").textContent = "已保存";
  } catch (error) {
    $("#saved-note").textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

$("#refetch").addEventListener("click", async (event) => {
  if (!state.currentItem) return;
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "抓取中";
  try {
    await api(`/api/bookmarks/${state.currentItem.id}/refetch`, { method: "POST" });
    await loadArticle(state.currentItem.id);
  } catch (error) {
    const status = $("#article-status");
    status.hidden = false;
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = "重新抓取";
  }
});

$("#delete").addEventListener("click", async () => {
  if (!state.currentItem) return;
  if (!window.confirm(`确定删除“${state.currentItem.title || "未命名收藏"}”吗？此操作不可撤销。`)) {
    return;
  }
  await api(`/api/bookmarks/${state.currentItem.id}`, { method: "DELETE" });
  state.currentItem = null;
  state.flash = "收藏已删除";
  window.location.hash = "#/library";
});

function initParticles() {
  const canvas = $("#particle-field");
  const context = canvas.getContext("2d");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pointer = { x: -1000, y: -1000, active: false };
  let particles = [];
  let animationFrame = 0;
  let width = 0;
  let height = 0;
  let ratio = 1;

  function createParticles() {
    const count = Math.max(18, Math.min(34, Math.round((width * height) / 47000)));
    particles = Array.from({ length: count }, (_, index) => {
      const x = ((index * 71) % 97) / 97 * width + (Math.random() - .5) * 48;
      const y = ((index * 43) % 89) / 89 * height + (Math.random() - .5) * 48;
      return {
        x,
        y,
        homeX: x,
        homeY: y,
        radius: index % 9 === 0 ? 2.2 : 1.25,
        opacity: index % 7 === 0 ? .34 : .22
      };
    });
  }

  function resize() {
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    createParticles();
    draw();
  }

  function draw() {
    context.clearRect(0, 0, width, height);
    for (const particle of particles) {
      context.beginPath();
      context.fillStyle = `rgba(83, 91, 96, ${particle.opacity})`;
      context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
      context.fill();
    }
  }

  function animate() {
    let moving = false;
    for (const particle of particles) {
      let targetX = particle.homeX;
      let targetY = particle.homeY;

      if (pointer.active && document.body.dataset.view === "home") {
        const dx = particle.homeX - pointer.x;
        const dy = particle.homeY - pointer.y;
        const distance = Math.hypot(dx, dy);
        const range = 112;
        if (distance < range && distance > 0) {
          const strength = (1 - distance / range) * 16;
          targetX += dx / distance * strength;
          targetY += dy / distance * strength;
        }
      }

      const ease = pointer.active ? .085 : .055;
      particle.x += (targetX - particle.x) * ease;
      particle.y += (targetY - particle.y) * ease;
      if (Math.abs(targetX - particle.x) > .08 || Math.abs(targetY - particle.y) > .08) {
        moving = true;
      }
    }

    draw();
    if (moving || pointer.active) {
      animationFrame = requestAnimationFrame(animate);
    } else {
      animationFrame = 0;
    }
  }

  function startAnimation() {
    if (reduceMotion) {
      draw();
      return;
    }
    if (!animationFrame) animationFrame = requestAnimationFrame(animate);
  }

  window.addEventListener("resize", resize);
  window.addEventListener("pointermove", (event) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
    startAnimation();
  });
  document.documentElement.addEventListener("pointerleave", () => {
    pointer.active = false;
    startAnimation();
  });

  resize();
}

window.addEventListener("hashchange", () => {
  handleRoute().catch(showRouteError);
});

function showRouteError(error) {
  const target = document.body.dataset.view === "home"
    ? $("#capture-message")
    : $("#library-message");
  target.textContent = `加载失败：${error.message}`;
  target.classList.add("error");
}

initParticles();

const legacyBookmarkId = Number(new URLSearchParams(window.location.search).get("bookmark"));
if (Number.isInteger(legacyBookmarkId) && legacyBookmarkId > 0) {
  window.history.replaceState({}, "", `/#/article/${legacyBookmarkId}`);
} else if (!window.location.hash) {
  window.location.hash = "#/home";
}

handleRoute().catch(showRouteError);
