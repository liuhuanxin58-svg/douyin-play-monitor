const STORAGE_KEY = "douyin-play-monitor-v2";

let state = load();
let timer = null;

const els = {
  accessToken: document.querySelector("#accessToken"),
  openId: document.querySelector("#openId"),
  backendBase: document.querySelector("#backendBase"),
  dateType: document.querySelector("#dateType"),
  refreshMinutes: document.querySelector("#refreshMinutes"),
  demoMode: document.querySelector("#demoMode"),
  saveSettingsBtn: document.querySelector("#saveSettingsBtn"),
  sampleBtn: document.querySelector("#sampleBtn"),
  addForm: document.querySelector("#addForm"),
  videoTitle: document.querySelector("#videoTitle"),
  douyinUrl: document.querySelector("#douyinUrl"),
  checkAllBtn: document.querySelector("#checkAllBtn"),
  cards: document.querySelector("#cards"),
  authBadge: document.querySelector("#authBadge"),
  videoCount: document.querySelector("#videoCount"),
  successCount: document.querySelector("#successCount"),
  playTotal: document.querySelector("#playTotal"),
  lastStatus: document.querySelector("#lastStatus"),
};

hydrate();
render();
startTimer();

els.saveSettingsBtn.addEventListener("click", () => {
  readSettings();
  save();
  startTimer();
  render();
  toast("配置已保存");
});

els.demoMode.addEventListener("change", () => {
  readSettings();
  save();
  render();
});

els.sampleBtn.addEventListener("click", () => {
  els.videoTitle.value = "授权账号作品示例";
  els.douyinUrl.value = "https://www.douyin.com/video/7388888888888888888";
});

els.addForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  readSettings();
  const url = els.douyinUrl.value.trim();
  const title = els.videoTitle.value.trim();
  if (!url) return;

  if (state.items.some((item) => normalizeUrl(item.url) === normalizeUrl(url))) {
    toast("这个作品链接已经添加过了");
    return;
  }

  const item = {
    id: createId(),
    title: title || `作品 ${state.items.length + 1}`,
    url,
    itemId: "",
    playTotal: null,
    likeTotal: null,
    commentTotal: null,
    shareTotal: null,
    resultList: [],
    status: "pending",
    message: "等待查询",
    updatedAt: "",
  };

  state.items.unshift(item);
  els.videoTitle.value = "";
  els.douyinUrl.value = "";
  save();
  render();
  await checkItem(item.id);
});

els.checkAllBtn.addEventListener("click", checkAll);

function load() {
  const stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("douyin-play-monitor-v1");
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      return {
        settings: {
          accessToken: parsed.settings?.accessToken || "",
          openId: parsed.settings?.openId || "",
          backendBase: parsed.settings?.backendBase || "",
          dateType: parsed.settings?.dateType || "1",
          refreshMinutes: parsed.settings?.refreshMinutes || "15",
          demoMode: parsed.settings?.demoMode ?? true,
        },
        items: Array.isArray(parsed.items) ? parsed.items : [],
      };
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }
  return {
    settings: {
      accessToken: "",
      openId: "",
      backendBase: "",
      dateType: "1",
      refreshMinutes: "15",
      demoMode: true,
    },
    items: [],
  };
}

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function hydrate() {
  els.accessToken.value = state.settings.accessToken || "";
  els.openId.value = state.settings.openId || "";
  els.backendBase.value = state.settings.backendBase || "";
  els.dateType.value = state.settings.dateType || "1";
  els.refreshMinutes.value = state.settings.refreshMinutes || "15";
  els.demoMode.checked = Boolean(state.settings.demoMode);
}

function readSettings() {
  state.settings = {
    accessToken: els.accessToken.value.trim(),
    openId: els.openId.value.trim(),
    backendBase: els.backendBase.value.trim().replace(/\/$/, ""),
    dateType: els.dateType.value,
    refreshMinutes: els.refreshMinutes.value,
    demoMode: els.demoMode.checked,
  };
}

function startTimer() {
  if (timer) clearInterval(timer);
  timer = null;
  const minutes = Number(state.settings.refreshMinutes || 0);
  if (!minutes) return;
  timer = setInterval(checkAll, minutes * 60 * 1000);
}

async function checkAll() {
  readSettings();
  save();
  for (const item of state.items) {
    await checkItem(item.id);
  }
}

async function checkItem(id) {
  const item = state.items.find((row) => row.id === id);
  if (!item) return;
  readSettings();

  item.status = "checking";
  item.message = "查询中";
  save();
  render();

  try {
    const data = state.settings.demoMode ? await demoCheck(item) : await realCheck(item);
    item.itemId = data.itemId || item.itemId;
    item.playTotal = data.playTotal;
    item.likeTotal = data.likeTotal ?? estimate(data.playTotal, 0.08);
    item.commentTotal = data.commentTotal ?? estimate(data.playTotal, 0.013);
    item.shareTotal = data.shareTotal ?? estimate(data.playTotal, 0.009);
    item.resultList = data.resultList || [];
    item.status = "ok";
    item.message = state.settings.demoMode ? "演示数据" : `近 ${state.settings.dateType === "15" ? "15" : "7"} 天播放量`;
    item.updatedAt = data.checkedAt || new Date().toISOString();
  } catch (error) {
    item.status = "failed";
    item.message = error.message || "查询失败";
    item.updatedAt = new Date().toISOString();
  }

  save();
  render();
}

async function realCheck(item) {
  if (!state.settings.accessToken || !state.settings.openId) {
    throw new Error("请先填写 access_token 和 open_id，或开启演示模式");
  }

  const apiBase = state.settings.backendBase || "";
  const response = await fetch(`${apiBase}/api/check-play`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      accessToken: state.settings.accessToken,
      openId: state.settings.openId,
      dateType: state.settings.dateType,
      url: item.url,
      itemId: item.itemId,
    }),
  });

  const json = await response.json();
  if (!response.ok || !json.ok) {
    throw new Error(json.error || `查询失败 HTTP ${response.status}`);
  }
  return json.data;
}

function demoCheck(item) {
  return new Promise((resolve) => {
    setTimeout(() => {
      const seed = Math.abs(hashCode(item.url + item.title));
      const days = state.settings.dateType === "15" ? 15 : 7;
      const resultList = Array.from({ length: days }, (_, index) => {
        const play = 120 + ((seed + index * 379) % 2600) + index * 95;
        return {
          date: dateOffset(index - days + 1),
          play,
        };
      });
      const playTotal = resultList.reduce((sum, row) => sum + row.play, 0);
      resolve({
        itemId: item.itemId || `demo_${seed}`,
        playTotal,
        likeTotal: estimate(playTotal, 0.085),
        commentTotal: estimate(playTotal, 0.014),
        shareTotal: estimate(playTotal, 0.01),
        resultList,
        checkedAt: new Date().toISOString(),
      });
    }, 420);
  });
}

function render() {
  const okItems = state.items.filter((item) => item.status === "ok");
  const totalPlay = okItems.reduce((sum, item) => sum + (Number(item.playTotal) || 0), 0);
  const configured = Boolean(state.settings.demoMode || (state.settings.accessToken && state.settings.openId));

  els.videoCount.textContent = state.items.length;
  els.successCount.textContent = okItems.length;
  els.playTotal.textContent = formatNumber(totalPlay);
  els.lastStatus.textContent = state.items[0]?.message || "待查询";
  els.authBadge.textContent = state.settings.demoMode ? "演示模式" : configured ? "已配置" : "未配置";
  els.authBadge.className = `pill ${configured ? "ok" : "muted"}`;

  if (!state.items.length) {
    els.cards.innerHTML = `
      <article class="empty-state">
        <strong>还没有作品</strong>
        <span>先粘贴一个抖音作品链接。没有接口权限时，可以开启演示模式查看完整流程。</span>
      </article>
    `;
    return;
  }

  els.cards.innerHTML = state.items.map(renderItem).join("");

  document.querySelectorAll("[data-check]").forEach((button) => {
    button.addEventListener("click", () => checkItem(button.dataset.check));
  });

  document.querySelectorAll("[data-delete]").forEach((button) => {
    button.addEventListener("click", () => {
      const item = state.items.find((row) => row.id === button.dataset.delete);
      const ok = confirm(`确定删除“${item?.title || "这个作品"}”吗？`);
      if (!ok) return;
      state.items = state.items.filter((row) => row.id !== button.dataset.delete);
      save();
      render();
    });
  });
}

function renderItem(item) {
  const list = Array.isArray(item.resultList) ? item.resultList : [];
  const max = Math.max(...list.map((row) => Number(row.play) || 0), 1);
  const bars = list.map((row) => {
    const height = Math.max(16, Math.round(((Number(row.play) || 0) / max) * 86));
    return `<div class="mini-bar" title="${escapeAttr(row.date)}：${formatNumber(row.play)}" style="height:${height}px"></div>`;
  }).join("");

  return `
    <article class="video-card">
      <div class="video-head">
        <div>
          <span class="pill ${item.status}">${statusText(item)}</span>
          <h3>${escapeHtml(item.title || "未命名作品")}</h3>
        </div>
        <div class="row-actions">
          <button class="icon-button" data-check="${item.id}" type="button" title="刷新">刷新</button>
          <button class="icon-button danger" data-delete="${item.id}" type="button" title="删除">删除</button>
        </div>
      </div>

      <a class="video-url" href="${escapeAttr(item.url)}" target="_blank" rel="noreferrer">${escapeHtml(item.url)}</a>

      <div class="metrics">
        <div><span>播放量</span><strong>${formatMaybe(item.playTotal)}</strong></div>
        <div><span>点赞</span><strong>${formatMaybe(item.likeTotal)}</strong></div>
        <div><span>评论</span><strong>${formatMaybe(item.commentTotal)}</strong></div>
        <div><span>分享</span><strong>${formatMaybe(item.shareTotal)}</strong></div>
      </div>

      <div class="trend">
        <div class="trend-head">
          <span>${item.message || "待查询"}</span>
          <span>${item.updatedAt ? formatDate(item.updatedAt) : "未更新"}</span>
        </div>
        <div class="bars">${bars || "<span class='muted-text'>暂无趋势数据</span>"}</div>
      </div>

      <div class="meta-line">${item.itemId ? `open_item_id：${escapeHtml(item.itemId)}` : "等待生成 open_item_id"}</div>
    </article>
  `;
}

function statusText(item) {
  if (item.status === "ok") return "已更新";
  if (item.status === "checking") return "查询中";
  if (item.status === "failed") return "失败";
  return "待查询";
}

function toast(message) {
  els.lastStatus.textContent = message;
}

function createId() {
  return `item-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeUrl(url) {
  return String(url || "").trim().replace(/\/$/, "");
}

function estimate(value, ratio) {
  return Math.max(0, Math.round((Number(value) || 0) * ratio));
}

function hashCode(value) {
  return String(value).split("").reduce((hash, char) => ((hash << 5) - hash + char.charCodeAt(0)) | 0, 0);
}

function dateOffset(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function formatMaybe(value) {
  return value == null ? "--" : formatNumber(value);
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("zh-CN");
}

function formatDate(value) {
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll("`", "&#096;");
}
