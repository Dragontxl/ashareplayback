/**
 * 盯盘时间轴 · 管理员后台 API（Cloudflare Worker）
 *
 * 职责：
 *   - 代理 GitHub API：触发 day-replay.yml、读取运行记录 / Release 成片、读写标识股票；
 *   - 代理归档数据：按日期列出可标识的股票；
 *   - 托管后台静态页面（admin/public）。
 *
 * 需要的 Worker 密钥（wrangler secret put）：
 *   ADMIN_TOKEN  后台登录口令
 *   GH_PAT       GitHub Personal Access Token（actions:write + contents:write）
 *
 * 普通变量见 wrangler.jsonc。
 */

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {status, headers: JSON_HEADERS});

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const MAX_MARKS = 30;
const MAX_NAME = 20;
const MAX_REASON = 24;

const cleanName = (value) => String(value ?? '').replace(/\s/g, '').slice(0, MAX_NAME);
const cleanReason = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_REASON);

function normalizeMarks(input) {
  const list = Array.isArray(input) ? input : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const name = cleanName(item.name);
    const match = EVENT_TIME_RE.exec(String(item.time ?? '').trim());
    if (!match) continue;
    const time = `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
    const reason = cleanReason(item.reason);
    if (!name || !reason) continue;
    const key = `${name}|${time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({name, time, reason});
    if (out.length >= MAX_MARKS) break;
  }
  return out;
}

const MAX_EVENTS = 20;
const EVENT_TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

function normalizeEvents(input) {
  const list = Array.isArray(input) ? input : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const match = EVENT_TIME_RE.exec(String(item.time ?? '').trim());
    if (!match) continue;
    const time = `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
    const duration = Math.min(60, Math.max(1, Math.round(Number(item.duration) || 8)));
    const text = String(item.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!text) continue;
    const key = `${time}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({time, duration, text});
    if (out.length >= MAX_EVENTS) break;
  }
  return out.sort((a, b) => a.time.localeCompare(b.time));
}

/** 定长比较，避免通过响应时间猜测口令。 */
function safeEqual(a, b) {
  const x = String(a);
  const y = String(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

function requireAuth(request, env) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!env.ADMIN_TOKEN || !token || !safeEqual(token, env.ADMIN_TOKEN)) {
    throw new HttpError(401, '登录口令不正确或已失效');
  }
}

const repoPath = (env) => `/repos/${env.GH_OWNER}/${env.GH_REPO}`;

async function gh(env, path, init = {}) {
  const headers = {
    authorization: `Bearer ${env.GH_PAT}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'ashare-admin',
    'x-github-api-version': '2022-11-28',
    ...(init.body ? {'content-type': 'application/json'} : {}),
    ...(init.headers || {}),
  };
  const res = await fetch(`https://api.github.com${path}`, {...init, headers});
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const message = typeof data === 'object' && data?.message ? data.message : `GitHub ${res.status}`;
    throw new HttpError(res.status === 404 ? 404 : 502, message);
  }
  return data;
}

const decodeBase64Utf8 = (value) => {
  const binary = atob(String(value).replace(/\s/g, ''));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

const encodeBase64Utf8 = (value) => {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

async function readRepoJson(env, filePath, normalize) {
  try {
    const file = await gh(env, `${repoPath(env)}/contents/${filePath}?ref=main`);
    const parsed = JSON.parse(decodeBase64Utf8(file.content));
    return {items: normalize(Array.isArray(parsed) ? parsed : parsed?.items), sha: file.sha};
  } catch (err) {
    if (err.status === 404) return {items: [], sha: null};
    throw err;
  }
}

async function writeRepoJson(env, filePath, items, label) {
  const {sha} = await readRepoJson(env, filePath, (value) => value);
  const body = {
    message: `chore(admin): 更新${label} ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    content: encodeBase64Utf8(`${JSON.stringify(items, null, 2)}\n`),
    branch: 'main',
    ...(sha ? {sha} : {}),
  };
  const res = await gh(env, `${repoPath(env)}/contents/${filePath}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
  return {sha: res?.content?.sha || null, items};
}

const readMarksFile = async (env) => {
  const {items, sha} = await readRepoJson(env, 'config/marks.json', normalizeMarks);
  return {marks: items, sha};
};

const writeMarksFile = async (env, marks) => {
  const {sha} = await writeRepoJson(env, 'config/marks.json', marks, '标识股票');
  return {sha, marks};
};

const readEventsFile = async (env) => {
  const {items, sha} = await readRepoJson(env, 'config/events.json', normalizeEvents);
  return {events: items, sha};
};

const writeEventsFile = async (env, events) => {
  const {sha} = await writeRepoJson(env, 'config/events.json', events, '盘中事件');
  return {sha, events};
};

async function listStocks(env, date) {
  const url = `${env.ARCHIVE_BASE}/${date}.json`;
  const res = await fetch(url, {
    headers: {
      'user-agent': 'ashare-admin',
      accept: 'application/json',
    },
    cf: {cacheTtl: 1800, cacheEverything: true},
  });
  if (!res.ok) throw new HttpError(404, `${date} 没有可用归档（HTTP ${res.status}）`);
  const raw = await res.json();
  const byName = new Map();
  const add = (name, symbol, clock) => {
    const key = cleanName(name);
    if (!key) return;
    const item = byName.get(key) || {name: key, symbol: '', times: []};
    if (symbol && !item.symbol) item.symbol = String(symbol);
    if (clock) {
      const t = String(clock);
      if (!item.times.includes(t)) item.times.push(t);
    }
    byName.set(key, item);
  };
  for (const stock of raw?.review?.stocks || []) {
    add(stock?.stock_chi_name || stock?.name, stock?.symbol);
  }
  // 从事件时间轴反推每只股票的异动时刻（HH:MM:SS，已跳过午休）。
  // 与渲染端 getEventBaseTime / layoutEvents 的换算保持一致：
  // 优先取 market.b；缺失时用首个事件时间反推当天零点。
  const events = raw?.monitor?.events || raw?.events || {};
  let baseTime = Number(raw?.market?.b || 0);
  if (!(baseTime > 0)) {
    for (const cat of Object.values(events)) {
      const t = cat?.time?.[0];
      if (typeof t === 'number' && t > 0) {
        const shifted = ((t + 8 * 3600) % 86400 + 86400) % 86400;
        baseTime = t - shifted;
        break;
      }
    }
  }
  const LUNCH_START = 41400;
  const LUNCH_END = 46800;
  const pad = (n) => String(n).padStart(2, '0');
  const clockOf = (rawTime) => {
    const internal = rawTime - baseTime;
    if (internal > LUNCH_START && internal < LUNCH_END) return '';
    const s = Math.max(0, internal);
    return `${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor((s % 3600) / 60))}:${pad(
      Math.floor(s % 60),
    )}`;
  };
  // 复刻渲染端 full 模式的事件展开（buildFullTimelineEvents）：
  // 1) 从 review.stocks 按 limit_timeline 分类出有切换记录的股票；
  // 2) 保留全部 base 事件（含每只股票的精确最终状态，如 11:26:51）；
  // 3) 加入 timeline 的每次切换点，但跳过与 base 最终状态同类别且滞后 ≤60s 的点
  //    （timeline 最终状态点是检测/取整时间，如 11:27:00，改用精确 base 时间）。
  // 这样每只股票的时间列表 = full 模式下该股票全部出现时间（含精确最终状态）。
  const normalizeTimeline = (rawStock) => {
    const items = rawStock?.limit_timeline?.items ?? rawStock?.limit_timeline?.Items;
    return Array.isArray(items)
      ? items
          .map((it) => ({
            timestamp: Number(it?.timestamp ?? it?.Timestamp),
            status: Number(it?.status ?? it?.Status),
          }))
          .filter((it) => it.timestamp > 0 && it.status > 0)
          .sort((a, b) => a.timestamp - b.timestamp)
      : [];
  };
  const pool = [];
  for (const rawStock of raw?.review?.stocks || []) {
    if (!rawStock || typeof rawStock !== 'object') continue;
    const first = Number(rawStock.first_limit_up);
    const last = Number(rawStock.last_limit_up);
    const lastBreak = Number(rawStock.last_break_limit_up);
    const downDays = Number(rawStock.limit_down_days);
    const timeline = normalizeTimeline(rawStock);
    // classifyStocks 的分类条件（info_zt / info_zb / info_dt）取并集
    if ((first > 0 && last > lastBreak) || (first > 0 && lastBreak > last) || downDays > 0) {
      pool.push({...rawStock, limit_timeline: {items: timeline}});
    }
  }
  const timelineByStock = new Map();
  for (const stock of pool) {
    const items = stock.limit_timeline.items;
    if (!items.length) continue;
    const name = cleanName(stock.stock_chi_name || stock.name);
    if (name) timelineByStock.set(name, items);
  }
  const FULL_CATS = new Set(['个股涨停', '炸板个股', '个股跌停', '翘板个股']);
  const statusToCat = (status) => {
    if (status === 2) return '炸板个股';
    if (status === 3) return '个股跌停';
    if (status === 4) return '翘板个股';
    return '个股涨停';
  };
  // 每只股票的 base 最终状态（类别 + 精确时间），用于判定 timeline 近重复点
  const baseFinal = new Map();
  for (const [catKey, cat] of Object.entries(events)) {
    if (!FULL_CATS.has(catKey)) continue;
    const times = Array.isArray(cat?.time) ? cat.time : [];
    const names = Array.isArray(cat?.event) ? cat.event : [];
    for (let i = 0; i < times.length; i++) {
      const name = String(names[i] || '').split(',')[0];
      if (!name || !timelineByStock.has(name)) continue;
      const t = Number(times[i]);
      if (!(t > 0)) continue;
      const arr = baseFinal.get(name) || [];
      arr.push({cat: catKey, time: t});
      baseFinal.set(name, arr);
    }
  }
  // 1) 保留全部 base 事件（含精确最终状态）
  for (const [catKey, cat] of Object.entries(events)) {
    const times = Array.isArray(cat?.time) ? cat.time : [];
    const names = Array.isArray(cat?.event) ? cat.event : [];
    for (let i = 0; i < times.length; i++) {
      const rawTime = Number(times[i]);
      if (!Number.isFinite(rawTime) || rawTime <= 0) continue;
      add(String(names[i] || '').split(',')[0], '', clockOf(rawTime));
    }
  }
  // 2) timeline 切换点：跳过与 base 最终状态同类别且滞后 0–60 秒的点（改用精确 base 时间）
  const TOLERANCE = 60;
  for (const [name, items] of timelineByStock) {
    const finals = baseFinal.get(name) || [];
    for (const item of items) {
      const t = Number(item.timestamp);
      const st = Number(item.status);
      if (!t || !st) continue;
      const cat = statusToCat(st);
      const isFinalDup = finals.some(
        (f) => f.cat === cat && t - f.time >= 0 && t - f.time <= TOLERANCE,
      );
      if (isFinalDup) continue;
      add(name, '', clockOf(t));
    }
  }
  for (const item of byName.values()) item.times.sort();
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

const runSummary = (run) => ({
  id: run.id,
  runNumber: run.run_number,
  title: run.display_title || run.name || `run #${run.run_number}`,
  name: run.name,
  event: run.event,
  status: run.status,
  conclusion: run.conclusion,
  createdAt: run.created_at,
  updatedAt: run.updated_at,
  htmlUrl: run.html_url,
  headSha: run.head_sha,
});

const releaseSummary = (release) => ({
  id: release.id,
  tag: release.tag_name,
  name: release.name || release.tag_name,
  body: release.body || '',
  createdAt: release.created_at,
  htmlUrl: release.html_url,
  assets: (release.assets || []).map((asset) => ({
    id: asset.id,
    name: asset.name,
    size: asset.size,
    contentType: asset.content_type,
    downloadUrl: asset.browser_download_url,
    updatedAt: asset.updated_at,
  })),
});

const DEFAULT_TITLE = '今日盘面，谁吃肉？谁吃面';
const MAX_TITLE = 60;

function validateDispatch(body, env) {
  const p = body || {};
  const date = String(p.date || '').trim();
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, '日期格式应为 YYYY-MM-DD');

  const mode = String(p.mode || 'full');
  if (!['full', 'final', 'both'].includes(mode)) throw new HttpError(400, '模式只能是 full / final / both');

  const duration = Number(p.duration ?? 180);
  if (!Number.isFinite(duration) || duration < 10 || duration > 900) {
    throw new HttpError(400, '时长需要在 10–900 秒之间');
  }

  const fps = Number(p.fps ?? 30);
  if (!Number.isFinite(fps) || fps < 1 || fps > 60) throw new HttpError(400, '帧率需要在 1–60 之间');

  const resolution = String(p.resolution || '1080p');
  if (!['720p', '1080p', '1440p', '4k'].includes(resolution)) {
    throw new HttpError(400, '分辨率不受支持');
  }

  const bgm = String(p.bgm ?? 'StarSky-TwoStepsFromHell.mp3');
  const bgms = (env.BGM_TRACKS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (bgm !== 'none' && bgms.length > 0 && !bgms.includes(bgm)) {
    throw new HttpError(400, '背景音乐不在可选列表里');
  }

  return {
    date,
    mode,
    duration: String(Math.round(duration)),
    fps: String(Math.round(fps)),
    resolution,
    excludeST: p.excludeST === true ? 'true' : 'false',
    bgm,
    uploadBili: p.uploadBili === false ? 'false' : 'true',
    autoAdd: p.autoAdd === false ? 'false' : 'true',
    title: String(p.title || DEFAULT_TITLE).replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) || DEFAULT_TITLE,
    marks: normalizeMarks(p.marks),
    events: normalizeEvents(p.events),
  };
}

async function api(request, env, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === '/api/health') return json({ok: true, at: new Date().toISOString()});

  requireAuth(request, env);

  if (path === '/api/config' && method === 'GET') {
    const {marks} = await readMarksFile(env);
    const {events} = await readEventsFile(env);
    return json({
      repo: `${env.GH_OWNER}/${env.GH_REPO}`,
      workflow: env.GH_WORKFLOW,
      archiveBase: env.ARCHIVE_BASE,
      bgms: (env.BGM_TRACKS || '').split(',').map((s) => s.trim()).filter(Boolean),
      defaultBgm: 'StarSky-TwoStepsFromHell.mp3',
      limits: {maxMarks: MAX_MARKS, maxName: MAX_NAME, maxReason: MAX_REASON},
      defaults: {
        mode: 'full',
        duration: 180,
        fps: 30,
        resolution: '1080p',
        excludeST: false,
        autoAdd: true,
        title: DEFAULT_TITLE,
      },
      marks,
      events,
    });
  }

  if (path === '/api/stocks' && method === 'GET') {
    const date = String(url.searchParams.get('date') || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, '请提供 YYYY-MM-DD 日期');
    const stocks = await listStocks(env, date);
    return json({date, count: stocks.length, stocks});
  }

  if (path === '/api/marks' && method === 'GET') {
    return json(await readMarksFile(env));
  }

  if (path === '/api/marks' && method === 'PUT') {
    const body = await request.json().catch(() => null);
    if (!body) throw new HttpError(400, '请求体不是合法 JSON');
    const marks = normalizeMarks(body.marks);
    if (marks.length === 0) throw new HttpError(400, '至少保留一条标识股票，或使用清空按钮');
    return json(await writeMarksFile(env, marks));
  }

  if (path === '/api/marks' && method === 'DELETE') {
    return json(await writeMarksFile(env, []));
  }

  if (path === '/api/events' && method === 'GET') {
    return json(await readEventsFile(env));
  }

  if (path === '/api/events' && method === 'PUT') {
    const body = await request.json().catch(() => null);
    if (!body) throw new HttpError(400, '请求体不是合法 JSON');
    return json(await writeEventsFile(env, normalizeEvents(body.events)));
  }

  if (path === '/api/events' && method === 'DELETE') {
    return json(await writeEventsFile(env, []));
  }

  if (path === '/api/dispatch' && method === 'POST') {
    const body = await request.json().catch(() => null);
    if (!body) throw new HttpError(400, '请求体不是合法 JSON');
    const input = validateDispatch(body, env);
    await gh(env, `${repoPath(env)}/actions/workflows/${env.GH_WORKFLOW}/dispatches`, {
      method: 'POST',
      body: JSON.stringify({
        ref: 'main',
        inputs: {
          date: input.date,
          mode: input.mode,
          duration: input.duration,
          fps: input.fps,
          resolution: input.resolution,
          exclude_st: input.excludeST,
          bgm: input.bgm,
          upload_bili: input.uploadBili,
          auto_add: input.autoAdd,
          title: input.title,
          marks: JSON.stringify(input.marks),
          events: JSON.stringify(input.events),
        },
      }),
    });
    return json({ok: true, dispatchedAt: new Date().toISOString(), input});
  }

  if (path === '/api/runs' && method === 'GET') {
    const runs = await gh(env, `${repoPath(env)}/actions/runs?per_page=12`);
    return json({runs: (runs.workflow_runs || []).map(runSummary)});
  }

  if (path === '/api/releases' && method === 'GET') {
    const releases = await gh(env, `${repoPath(env)}/releases?per_page=10`);
    return json({
      releases: (releases || []).filter((r) => String(r.tag_name || '').startsWith('replay-')).map(releaseSummary),
    });
  }

  throw new HttpError(404, '接口不存在');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }
    try {
      return await api(request, env, url);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      const message = err?.message || '服务异常';
      if (status >= 500) console.error(`[api] ${url.pathname} -> ${message}`);
      return json({error: message}, status);
    }
  },
};
