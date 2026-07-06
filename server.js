const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";
const PUBLIC_DIR = path.join(__dirname, "public");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "OPTIONS") {
      return sendText(res, 204, "");
    }

    if (url.pathname === "/api/health" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, service: "douyin-play-monitor", time: new Date().toISOString() });
    }

    if (url.pathname === "/api/check-play" && req.method === "POST") {
      return handleCheckPlay(req, res);
    }

    return serveStatic(url.pathname, res);
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error.message || "服务异常" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Douyin play monitor running at http://${HOST}:${PORT}/`);
});

async function handleCheckPlay(req, res) {
  const body = await readJson(req);
  const accessToken = String(body.accessToken || "").trim();
  const openId = String(body.openId || "").trim();
  const douyinUrl = String(body.url || "").trim();
  const dateType = Number(body.dateType || 1);
  const manualItemId = String(body.itemId || "").trim();

  if (!accessToken) return sendJson(res, 400, { ok: false, error: "缺少 access_token" });
  if (!openId) return sendJson(res, 400, { ok: false, error: "缺少 open_id" });
  if (!douyinUrl && !manualItemId) return sendJson(res, 400, { ok: false, error: "请填写抖音作品链接" });

  const videoId = extractVideoId(douyinUrl);
  let itemId = manualItemId;
  let convertRaw = null;

  if (!itemId) {
    if (!videoId) {
      return sendJson(res, 400, {
        ok: false,
        error: "无法从链接中识别 video_id。请使用 /video/数字ID 的链接，或手动填写 open_item_id。",
      });
    }
    const converted = await convertVideoId({ accessToken, openId, videoId });
    itemId = converted.itemId;
    convertRaw = converted.raw;
  }

  const playData = await getPlayData({ accessToken, openId, itemId, dateType });
  const list = Array.isArray(playData.resultList) ? playData.resultList : [];
  const playTotal = list.reduce((sum, row) => sum + (Number(row.play) || 0), 0);

  return sendJson(res, 200, {
    ok: true,
    data: {
      videoId,
      itemId,
      dateType,
      playTotal,
      resultList: list,
      checkedAt: new Date().toISOString(),
      raw: {
        convert: convertRaw,
        play: playData.raw,
      },
    },
  });
}

async function convertVideoId({ accessToken, openId, videoId }) {
  const endpoint = new URL("https://open.douyin.com/api/apps/v1/convert_video_id/video_id_to_open_item_id/");
  endpoint.searchParams.set("open_id", openId);
  endpoint.searchParams.set("video_id", videoId);

  const json = await douyinFetch(endpoint, accessToken);
  const data = json.data || {};
  const itemId =
    data.convert_result ||
    data.open_item_id ||
    data.item_id ||
    data?.data?.convert_result;

  if (!itemId) {
    throw new Error("video_id 转 open_item_id 失败，请检查该视频是否属于授权账号，或接口是否已开通。");
  }

  return { itemId, raw: json };
}

async function getPlayData({ accessToken, openId, itemId, dateType }) {
  const endpoint = new URL("https://open.douyin.com/api/apps/v1/item/get_play/");
  endpoint.searchParams.set("open_id", openId);
  endpoint.searchParams.set("item_id", itemId);
  endpoint.searchParams.set("date_type", String(dateType));

  const json = await douyinFetch(endpoint, accessToken);
  const data = json.data || {};
  const inner = data.data || data;
  const resultList = inner.result_list || inner.list || [];

  return { resultList, raw: json };
}

async function douyinFetch(endpoint, accessToken) {
  const response = await fetch(endpoint.toString(), {
    method: "GET",
    headers: {
      "access-token": accessToken,
      "content-type": "application/json",
    },
  });

  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`抖音接口返回非 JSON：${text.slice(0, 160)}`);
  }

  if (!response.ok) {
    throw new Error(`抖音接口 HTTP ${response.status}：${JSON.stringify(json).slice(0, 220)}`);
  }

  const errNo = json.err_no ?? json.error_code ?? json.data?.error_code ?? json.data?.extra?.error_code;
  if (errNo && Number(errNo) !== 0) {
    const message = json.err_msg || json.description || json.data?.description || json.data?.extra?.description || "接口错误";
    throw new Error(`${message}（错误码 ${errNo}）`);
  }

  return json;
}

function extractVideoId(input) {
  const text = String(input || "");
  const videoMatch = text.match(/\/video\/(\d+)/);
  if (videoMatch) return videoMatch[1];
  const modalMatch = text.match(/[?&]modal_id=(\d+)/);
  if (modalMatch) return modalMatch[1];
  const digits = text.match(/\b\d{12,}\b/);
  return digits ? digits[0] : "";
}

function serveStatic(pathname, res) {
  let filePath = pathname === "/" ? "/index.html" : pathname;
  filePath = path.normalize(decodeURIComponent(filePath)).replace(/^(\.\.[/\\])+/, "");
  const absolute = path.join(PUBLIC_DIR, filePath);

  if (!absolute.startsWith(PUBLIC_DIR)) {
    return sendText(res, 403, "Forbidden");
  }

  fs.readFile(absolute, (error, data) => {
    if (error) return sendText(res, 404, "Not Found");
    const type = MIME[path.extname(absolute).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, { "content-type": type });
    res.end(data);
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1024 * 1024) {
        req.destroy();
        reject(new Error("请求体过大"));
      }
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error("请求体不是有效 JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "access-control-allow-origin": ALLOWED_ORIGIN,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,access-token",
    "content-type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(body));
}

function sendText(res, status, text) {
  res.writeHead(status, {
    "access-control-allow-origin": ALLOWED_ORIGIN,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,access-token",
    "content-type": "text/plain; charset=utf-8",
  });
  res.end(text);
}
