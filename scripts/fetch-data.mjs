#!/usr/bin/env node
/**
 * 抓取某个交易日的盯盘归档，并归一化成 Remotion 渲染所需的 JSON。
 *
 * 数据来源（默认）：
 *   https://ashare.ldragon.xyz/archive/YYYY-MM-DD.json
 *
 * 用法：
 *   node scripts/fetch-data.mjs --date 2026-12-11 --out data/day.json
 *   node scripts/fetch-data.mjs --date auto --out data/day.json
 *   node scripts/fetch-data.mjs --file ./some-archive.json --out data/day.json
 *   node scripts/fetch-data.mjs --url https://.../archive.json --out data/day.json
 *
 * 输出结构对齐原项目 GetStockMonitorDataByDate 的返回值，见 src/types.ts。
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DEFAULT_ARCHIVE_BASE = 'https://ashare.ldragon.xyz/archive';
const DEFAULT_STATUS_BASE = 'https://ashare-data.ldragon.xyz';
const LUNCH_END = 46800; // 13:00
const LUNCH_GAP = 5400; // 90 分钟

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq >= 0) {
      out[token.slice(2, eq)] = token.slice(eq + 1);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next == null || next.startsWith('--')) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const archiveBase = String(
  args['archive-base'] || process.env.ARCHIVE_BASE_URL || DEFAULT_ARCHIVE_BASE,
).replace(/\/+$/, '');
const statusBase = String(
  args['status-base'] || process.env.ASHARE_DATA_BASE_URL || DEFAULT_STATUS_BASE,
).replace(/\/+$/, '');
const token = process.env.ASHARE_DATA_TOKEN || '';
const outputPath = path.resolve(ROOT, String(args.out || 'data/day.json'));
const dateArg = args.date == null ? 'auto' : String(args.date);
const sourceArg = args.file
  ? 'file'
  : args.url
    ? 'url'
    : args.source == null
      ? 'auto'
      : String(args.source);

// ---------------------------------------------------------------------------
// 时间工具（固定使用北京时间，避免 GitHub Actions 的 UTC 环境把日界线算错）
// ---------------------------------------------------------------------------

const BEIJING_OFFSET = 8 * 3600;

function beijingToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return parts;
}

function addDays(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d) + delta * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 北京时间当天 00:00:00 对应的 Unix 秒。 */
function beijingMidnight(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 1000 - BEIJING_OFFSET;
}

function formatBeijingClock(unixSeconds) {
  const s = Math.max(0, Math.round(unixSeconds));
  // 东八区无夏令时，直接加 8 小时再取 UTC 时分秒
  const shifted = s + BEIJING_OFFSET;
  const secOfDay = ((shifted % 86400) + 86400) % 86400;
  return formatClock(secOfDay);
}

function formatClock(secOfDay) {
  const s = Math.max(0, Math.round(secOfDay));
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function normalizeDate(value) {
  const s = String(value || '').trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  }
  return '';
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, options = {}, retries = 3) {
  let lastErr;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...options,
        headers: {
          'user-agent': 'ashareplayback/1.0 (+https://github.com/)',
          accept: 'application/json,*/*',
          ...(token && options.withAuth ? {authorization: `Bearer ${token}`} : {}),
          ...(options.headers || {}),
        },
        signal: AbortSignal.timeout(60_000),
      });
      return res;
    } catch (err) {
      lastErr = err;
      await sleep(700 * (attempt + 1));
    }
  }
  throw lastErr;
}

async function fetchJson(url, options = {}) {
  const res = await request(url, options);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GET ${url} -> HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  return res.json();
}

async function archiveHasData(date) {
  const url = `${archiveBase}/${date}.json`;
  try {
    const res = await request(url, {method: 'GET'});
    if (!res.ok) return false;
    const raw = await res.json();
    const monitor = raw?.monitor || {};
    const market = monitor.market || raw?.market || {};
    const eventCount = Object.values(monitor.events || raw?.events || {}).reduce(
      (total, cat) => total + (Array.isArray(cat?.time) ? cat.time.length : 0),
      0,
    );
    const trend = market.sse_trend || market.trend;
    const hasMarket =
      (Array.isArray(market.changes) && market.changes.length > 0) ||
      Boolean(trend?.candle) ||
      (Array.isArray(raw?.review?.stocks) && raw.review.stocks.length > 0);
    return eventCount > 0 || hasMarket;
  } catch {
    return false;
  }
}

async function latestArchiveDate() {
  // 优先使用归档日期接口（需要 token）；失败则从今天开始向前探测公开 CDN。
  if (token) {
    try {
      const data = await fetchJson(`${statusBase}/api/runtime/archive-dates`, {
        withAuth: true,
      });
      const list = Array.isArray(data?.dates) ? data.dates : [];
      if (list.length > 0) return normalizeDate(list[0]);
    } catch (err) {
      console.warn(`[fetch] 归档日期接口不可用，改为 CDN 探测：${err.message}`);
    }
  }

  const today = beijingToday();
  for (let i = 0; i < 21; i++) {
    const date = addDays(today, -i);
    if (await archiveHasData(date)) return date;
  }
  throw new Error('最近 21 天没有找到可用归档，请显式传入 --date YYYY-MM-DD');
}

async function resolveDate() {
  if (sourceArg === 'file' || sourceArg === 'url') {
    return dateArg !== 'auto' ? normalizeDate(dateArg) : '';
  }
  if (dateArg === 'auto' || dateArg === 'latest') return latestArchiveDate();
  const date = normalizeDate(dateArg);
  if (!date) throw new Error(`无法识别的日期：${dateArg}`);
  return date;
}

// ---------------------------------------------------------------------------
// 归一化
// ---------------------------------------------------------------------------

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function normalizeEventCategory(raw, key) {
  const time = Array.isArray(raw?.time) ? raw.time : Array.isArray(raw?.Time) ? raw.Time : [];
  const event = Array.isArray(raw?.event) ? raw.event : Array.isArray(raw?.Event) ? raw.Event : [];
  const clue = Array.isArray(raw?.clue) ? raw.clue : Array.isArray(raw?.Clue) ? raw.Clue : [];
  const rows = [];
  for (let i = 0; i < time.length; i++) {
    const t = num(time[i]);
    if (t <= 0) continue;
    let name = String(event[i] ?? '');
    // 板块异动在源项目里只保留中文逗号前的简短名称，避免竖排标签过长。
    if (key === '板块异动') {
      name = name.split('，')[0].split(',')[0];
    }
    rows.push({t, name, clue: String(clue[i] ?? '')});
  }
  rows.sort((a, b) => a.t - b.t);
  return {
    time: rows.map((r) => r.t),
    event: rows.map((r) => r.name),
    clue: rows.map((r) => r.clue),
  };
}

function normalizeEvents(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue;
    if (!Array.isArray(value.time) && !Array.isArray(value.Time)) continue;
    out[key] = normalizeEventCategory(value, key);
  }
  return out;
}

function normalizeStock(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const items = raw?.limit_timeline?.items ?? raw?.limit_timeline?.Items;
  const timeline = Array.isArray(items)
    ? items
        .map((it) => ({
          timestamp: num(it?.timestamp ?? it?.Timestamp),
          status: num(it?.status ?? it?.Status),
        }))
        .filter((it) => it.timestamp > 0 && it.status > 0)
        .sort((a, b) => a.timestamp - b.timestamp)
    : [];
  return {
    ...raw,
    limit_timeline: {items: timeline},
  };
}

function classifyStocks(stocks) {
  const info_zt = [];
  const info_dt = [];
  const info_zb = [];
  for (const raw of Array.isArray(stocks) ? stocks : []) {
    const s = normalizeStock(raw);
    if (!s) continue;
    const first = num(s.first_limit_up);
    const last = num(s.last_limit_up);
    const lastBreak = num(s.last_break_limit_up);
    const downDays = num(s.limit_down_days);
    if (first > 0 && last > lastBreak) info_zt.push(s);
    else if (first > 0 && lastBreak > last) info_zb.push(s);
    if (downDays > 0) info_dt.push(s);
  }
  return {info_zt, info_dt, info_zb};
}

function extractMarketLines(marketRaw) {
  let lines = [];
  let preClose = 0;

  if (!marketRaw || typeof marketRaw !== 'object') return {lines, preClose};

  if (Array.isArray(marketRaw.changes) && marketRaw.changes.length > 0) {
    // 已经是归一化过的 market
    const form = marketRaw.time_init1_form || marketRaw.timeInit1Form || [];
    const changes = marketRaw.changes || marketRaw.Changes || [];
    return {alreadyNormalized: true, form, changes, b: num(marketRaw.b), preClose: num(marketRaw.prevClose)};
  }

  const trend = marketRaw.sse_trend || marketRaw.trend;
  if (trend && typeof trend === 'object') {
    const candle = trend.candle;
    if (Array.isArray(candle)) {
      for (const item of candle) {
        const t = num(item?.tick_at ?? item?.time ?? item?.timestamp);
        const p = num(item?.close_px ?? item?.close ?? item?.price);
        if (t > 0 && p > 0) lines.push([t, p]);
      }
    } else if (candle && typeof candle === 'object') {
      if (Array.isArray(candle.lines)) {
        preClose = num(candle.pre_close_px);
        lines = candle.lines;
      } else {
        const codes = Object.keys(candle);
        const code = codes.includes('000001.SS') ? '000001.SS' : codes[0];
        const one = candle[code];
        if (one && Array.isArray(one.lines)) {
          preClose = num(one.pre_close_px);
          lines = one.lines;
        }
      }
    }
  }

  const parsed = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    const t = num(Array.isArray(line) ? line[0] : line?.tick_at);
    const p = num(Array.isArray(line) ? line[1] : line?.close_px ?? line?.price);
    if (t > 0 && p > 0) parsed.push([t, p]);
  }
  parsed.sort((a, b) => a[0] - b[0]);
  return {lines: parsed, preClose};
}

function normalizeMarket(marketRaw, date, events, indicators) {
  const extracted = extractMarketLines(marketRaw);
  const fallbackB = fallbackBaseTime(date, events, indicators);

  if (extracted.alreadyNormalized) {
    const form = extracted.form.map(num);
    const changes = extracted.changes.map(num);
    const n = Math.min(form.length, changes.length);
    return {
      time_init1: [],
      time_init1_form: form.slice(0, n),
      changes: changes.slice(0, n),
      datas: [],
      b: extracted.b > 0 ? extracted.b : fallbackB,
      prevClose: extracted.preClose,
    };
  }

  let lines = extracted.lines;
  let preClose = extracted.preClose;
  if (!(preClose > 0)) preClose = lines.length > 0 ? lines[0][1] : 0;

  const b = fallbackB > 0 ? fallbackB : lines.length > 0 ? lines[0][0] - 34200 : 0;
  const times = lines.map(([t]) => t);
  const prices = lines.map(([, p]) => p);
  const form = times.map((t) => {
    const sec = t - b;
    return sec >= LUNCH_END ? sec - LUNCH_GAP : sec;
  });
  const changes = prices.map((p) => (preClose > 0 ? ((p - preClose) / preClose) * 100 : 0));

  return {
    time_init1: times,
    time_init1_form: form,
    changes,
    datas: prices,
    b,
    prevClose: preClose,
  };
}

function fallbackBaseTime(date, events, indicators) {
  if (date) return beijingMidnight(date);
  for (const cat of Object.values(events || {})) {
    const t = cat?.time?.[0];
    if (t > 0) {
      const sec = ((t + BEIJING_OFFSET) % 86400 + 86400) % 86400;
      return t - sec;
    }
  }
  const t = indicators?.series?.[0]?.t;
  if (t > 0) {
    const sec = ((t + BEIJING_OFFSET) % 86400 + 86400) % 86400;
    return t - sec;
  }
  return 0;
}

function normalizeIndicators(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {...raw};
  if (Array.isArray(raw.series)) {
    out.series = raw.series
      .map((p) => ({
        ...p,
        t: num(p?.t ?? p?.Timestamp),
        r: num(p?.r ?? p?.RiseCount),
        f: num(p?.f ?? p?.FallCount),
        a: p?.a ?? p?.Turnover ?? '',
        c: p?.c ?? p?.TurnoverChange ?? '',
      }))
      .filter((p) => p.t > 0)
      .sort((a, b) => a.t - b.t);
  } else {
    out.series = [];
  }
  return out;
}

function lastEventTime(events) {
  let last = 0;
  for (const cat of Object.values(events || {})) {
    const arr = cat?.time || [];
    for (const t of arr) if (t > last) last = t;
  }
  return last;
}

function normalize(raw, inputDate) {
  // 已经是本项目输出的归一化结构
  if (raw && !raw.monitor && (raw.market || raw.stockInfo || raw.indicators || raw.events)) {
    const date = normalizeDate(raw.tradeDate || raw.meta?.date || inputDate);
    const events = normalizeEvents(raw.events);
    const indicators = normalizeIndicators(raw.indicators);
    const market = normalizeMarket(raw.market, date, events, indicators);
    const stockInfo = raw.stockInfo
      ? {
          info_zt: (raw.stockInfo.info_zt || []).map(normalizeStock).filter(Boolean),
          info_dt: (raw.stockInfo.info_dt || []).map(normalizeStock).filter(Boolean),
          info_zb: (raw.stockInfo.info_zb || []).map(normalizeStock).filter(Boolean),
        }
      : {info_zt: [], info_dt: [], info_zb: []};
    const updateTs =
      num(raw.updateTimestamp) ||
      num(indicators?.series?.at(-1)?.t) ||
      lastEventTime(events);
    return {
      meta: {
        date,
        generatedAt: new Date().toISOString(),
        source: raw.meta?.source || 'normalized',
      },
      tradeDate: date,
      updateTime: raw.updateTime || (updateTs > 0 ? formatBeijingClock(updateTs) : '15:00:00'),
      updateTimestamp: updateTs,
      title: raw.title || `${date} 大盘走势与异动`,
      market,
      events,
      stockInfo,
      indicators,
    };
  }

  const meta = raw?.meta || {};
  const monitor = raw?.monitor || {};
  const review = raw?.review || {};
  const date = normalizeDate(meta.date || inputDate) || inputDate;
  const events = normalizeEvents(monitor.events);
  const indicators = normalizeIndicators(monitor.indicators);
  const stockInfo = classifyStocks(review.stocks ?? raw?.stocks ?? []);
  const market = normalizeMarket(monitor.market, date, events, indicators);
  const updateTs =
    num(meta.target_ts) || num(indicators?.series?.at(-1)?.t) || lastEventTime(events);

  return {
    meta: {
      date,
      generatedAt: new Date().toISOString(),
      source: monitor.market ? 'archive' : 'snapshot',
    },
    tradeDate: date,
    updateTime: updateTs > 0 ? formatBeijingClock(updateTs) : '15:00:00',
    updateTimestamp: updateTs,
    title: `${date} 大盘走势与异动`,
    market,
    events,
    stockInfo,
    indicators,
  };
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  const date = await resolveDate();
  let raw;
  let sourceLabel;

  if (args.file) {
    const file = path.resolve(process.cwd(), String(args.file));
    raw = JSON.parse(await fs.readFile(file, 'utf8'));
    sourceLabel = `file:${file}`;
  } else if (args.url) {
    raw = await fetchJson(String(args.url));
    sourceLabel = `url:${args.url}`;
  } else {
    const effectiveDate = date || (await latestArchiveDate());
    const url = `${archiveBase}/${effectiveDate}.json`;
    raw = await fetchJson(url);
    sourceLabel = url;
  }

  const data = normalize(raw, date || normalizeDate(raw?.meta?.date));
  if (!data.meta.date) throw new Error('数据中缺少交易日 meta.date，无法确定回放日期');

  const marketPoints = data.market?.changes?.length || 0;
  const eventCats = Object.keys(data.events || {});
  const eventCount = eventCats.reduce((n, k) => n + (data.events[k].time?.length || 0), 0);
  const timelineStocks = [...data.stockInfo.info_zt, ...data.stockInfo.info_dt, ...data.stockInfo.info_zb]
    .filter((s) => s.limit_timeline?.items?.length);
  const timelineItems = timelineStocks.reduce((n, s) => n + s.limit_timeline.items.length, 0);
  const seriesPoints = data.indicators?.series?.length || 0;

  if (marketPoints === 0 && eventCount === 0) {
    throw new Error('归档中没有分时线也没有事件，无法生成回放');
  }

  await fs.mkdir(path.dirname(outputPath), {recursive: true});
  await fs.writeFile(outputPath, JSON.stringify(data), 'utf8');

  console.log(`[fetch] 数据源: ${sourceLabel}`);
  console.log(`[fetch] 交易日: ${data.meta.date}  更新: ${data.updateTime}`);
  console.log(`[fetch] 分时点: ${marketPoints}  事件: ${eventCount} (${eventCats.join(' / ') || '无'})`);
  console.log(
    `[fetch] 股票池: 涨停 ${data.stockInfo.info_zt.length} / 跌停 ${data.stockInfo.info_dt.length} / 炸板 ${data.stockInfo.info_zb.length}`,
  );
  console.log(`[fetch] limit_timeline: ${timelineStocks.length} 只股票 / ${timelineItems} 个状态点`);
  console.log(`[fetch] 盘中指标采样: ${seriesPoints} 个点`);
  if (timelineItems === 0) {
    console.warn('[fetch] 警告: 没有 limit_timeline，“完整切换”将退化为事件池单点模式');
  }
  console.log(`[fetch] 已写入: ${outputPath}`);
}

main().catch((err) => {
  console.error(`[fetch] 失败: ${err.stack || err.message}`);
  process.exit(1);
});
