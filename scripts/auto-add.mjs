#!/usr/bin/env node
/**
 * 自动添加「标识股票」与「盘中事件」：调用大模型（默认 Agnes 3.0 Flash）根据当日盘面数据生成。
 *
 * 用法：
 *   node scripts/auto-add.mjs
 *   node scripts/auto-add.mjs --data data/day.json --out-marks out/marks.json --out-events out/events.json
 *
 * 环境变量（GitHub Actions 侧注入）：
 *   LLM_API_KEY       大模型 API Key（必填；缺省时跳过自动生成并输出空数组）
 *   LLM_BASE_URL      OpenAI 兼容 base url（默认 https://api.agnes-ai.cn/v1）
 *   LLM_MODEL         模型名（默认 agnes-3.0-flash）
 *   LLM_MAX_RETRIES   失败重试次数（默认 3）
 *   LLM_RETRY_DELAY_MS 每次重试间隔（默认 3000）
 *
 * 输出：
 *   写入 out/marks.json 与 out/events.json，格式与 merge-marks/merge-events 完全一致
 *   （marks: {name,time,reason}；events: {time,duration,text}），供 build-props.mjs 消费。
 *
 * 归一化规则复刻 merge-marks.mjs / merge-events.mjs：
 *   - marks：name 去空白 ≤20、time 校验 HH:MM:SS、reason 合并空白 ≤24，按 name+time 去重，最多 30；
 *   - events：time 校验 HH:MM:SS、duration 收敛到 1–60、text ≤40，按 time+text 去重并按时间排序，最多 20。
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const BASE_URL = String(process.env.LLM_BASE_URL || 'https://api.agnes-ai.cn/v1').replace(/\/+$/, '');
const MODEL = String(process.env.LLM_MODEL || 'agnes-3.0-flash');
const API_KEY = String(process.env.LLM_API_KEY || '').trim();
const MAX_RETRIES = Math.max(1, Number(process.env.LLM_MAX_RETRIES || 3));
const RETRY_DELAY_MS = Math.max(0, Number(process.env.LLM_RETRY_DELAY_MS || 3000));

const MAX_MARKS = 30;
const MAX_NAME = 20;
const MAX_REASON = 24;
const MAX_EVENTS = 20;
const MAX_TEXT = 40;
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const LUNCH_START = 41400; // 11:30
const LUNCH_END = 46800; // 13:00

/** 全/半角与空白归一，用于把 LLM 给出的股票名匹配回当日数据里的精确名称。 */
const canonicalName = (value) =>
  String(value ?? '')
    .normalize('NFKC')
    .replace(/\s/g, '')
    .toLowerCase();

/** 当日数据里全部股票名（涨停/炸板/跌停池 + 各类事件），按归一形式建索引。 */
function exactNamesFromData(d) {
  const map = new Map();
  const add = (name) => {
    if (!name || map.has(canonicalName(name))) return;
    map.set(canonicalName(name), name);
  };
  for (const pool of ['info_zt', 'info_dt', 'info_zb']) {
    for (const stock of d?.stockInfo?.[pool] || []) {
      add(cleanName(stock?.stock_chi_name));
    }
  }
  for (const cat of Object.values(d?.events || {})) {
    for (const raw of cat?.event || []) {
      add(cleanName(String(raw || '').split(',')[0]));
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// 基础工具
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const cleanName = (value) => String(value ?? '').replace(/\s/g, '').slice(0, MAX_NAME);
const cleanReason = (value) =>
  String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_REASON);
const cleanText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
const cleanTime = (value) => {
  const match = TIME_RE.exec(String(value ?? '').trim());
  if (!match) return '';
  return `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
};

// ---------------------------------------------------------------------------
// 盘面摘要（LLM 输入）
// ---------------------------------------------------------------------------

/** unix 秒 -> 北京时间 HH:MM:SS（相对 market.b 零点）；午休时段返回 ''。 */
function clockOf(unix, base) {
  if (!(base > 0)) return '';
  const s = Math.max(0, Math.round(unix - base));
  if (s > LUNCH_START && s < LUNCH_END) return '';
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

const pct = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '-';
  return `${(n * 100).toFixed(1)}%`;
};

function buildSummary(d) {
  const lines = [];
  const ind = d.indicators || {};
  const base = Number(d.market?.b || 0);

  lines.push(
    `指标：涨${ind.rise_count ?? '-'} 跌${ind.fall_count ?? '-'}｜涨停${ind.limit_up_count ?? '-'} 跌停${ind.limit_down_count ?? '-'} 炸板${ind.limit_up_broken_count ?? '-'}（炸板率${pct(ind.limit_up_broken_ratio)}）｜成交${ind.turnover ?? '-'}（${ind.turnover_change ?? '-'}）`,
  );
  lines.push(
    `指数：上证${ind.sz_index_price ?? '-'}(${ind.sz_index_change ?? '-'}) 深成${ind.sc_index_price ?? '-'}(${ind.sc_index_change ?? '-'}) 创业${ind.cyb_index_price ?? '-'}(${ind.cyb_index_change ?? '-'}) 科创${ind.kcb_index_price ?? '-'}(${ind.kcb_index_change ?? '-'})`,
  );

  const bd = d.events?.['板块异动'];
  if (Array.isArray(bd?.time) && bd.time.length) {
    lines.push('');
    lines.push('【板块异动】');
    for (let i = 0; i < Math.min(bd.time.length, 15); i++) {
      const t = clockOf(bd.time[i], base);
      const ev = String(bd.event?.[i] ?? '').slice(0, 40);
      const clue = String(bd.clue?.[i] ?? '').replace(/\s+/g, ' ').slice(0, 60);
      lines.push(`- ${t} ${ev}${clue ? `：${clue}` : ''}`);
    }
  }

  const platesOf = (s) => (s?.surge_reason?.related_plates || []).map((p) => p.plate_name).filter(Boolean).join('/');
  const reasonOf = (s, len) => String(s?.surge_reason?.stock_reason || '').replace(/\s+/g, ' ').slice(0, len);

  const zt = d.stockInfo?.info_zt || [];
  lines.push('');
  lines.push(`【涨停池 ${zt.length} 只】`);
  for (const s of zt.slice(0, 40)) {
    const name = s?.stock_chi_name || '';
    if (!name) continue;
    const board = s.limit_up_days ? `${s.limit_up_days}板` : '';
    const first = clockOf(s.first_limit_up, base);
    const last = clockOf(s.last_limit_up, base);
    const plate = platesOf(s);
    const reason = reasonOf(s, 60);
    lines.push(
      `- ${name} ${board} 首封${first}${last && last !== first ? ` 末封${last}` : ''}${plate ? ` [${plate}]` : ''}${reason ? `：${reason}` : ''}`,
    );
  }

  const zb = d.stockInfo?.info_zb || [];
  lines.push('');
  lines.push(`【炸板池 ${zb.length} 只】`);
  for (const s of zb.slice(0, 30)) {
    const name = s?.stock_chi_name || '';
    if (!name) continue;
    const bt = s.break_limit_up_times ? `炸${s.break_limit_up_times}次` : '';
    const last = clockOf(s.last_break_limit_up || s.last_limit_up, base);
    const plate = platesOf(s);
    const reason = reasonOf(s, 50);
    lines.push(`- ${name} ${bt} 末炸${last}${plate ? ` [${plate}]` : ''}${reason ? `：${reason}` : ''}`);
  }

  const dt = d.stockInfo?.info_dt || [];
  if (dt.length) {
    lines.push('');
    lines.push(`【跌停池 ${dt.length} 只】`);
    lines.push(`- ${dt.slice(0, 20).map((s) => s?.stock_chi_name).filter(Boolean).join('、')}`);
  }

  return lines.join('\n');
}

const SYSTEM_PROMPT = `你是A股盘面复盘助手。根据给定某交易日的盘面数据，挑选适合在视频回放中「标识」的股票，以及值得提示的「盘中事件」。

输出规则：
1. marks（标识股票，最多 30 只）：
   - 每项 {name, time, reason}；
   - name 必须来自当日涨停/炸板/跌停池，并与输入中的股票名完全一致（保留原样，不要改动全角/半角字符）；
   - time 用该股当日封板/炸板时刻（HH:MM:SS，北京时间），不要用午休时段；
   - reason 简短（≤24 字），如「3连板龙头」「AI高标一字板」「炸板回封」；
   - 优先挑高标、题材龙头、有明确逻辑的股，避免重复标注同一只股。
2. events（盘中事件，最多 20 条）：
   - 每项 {time, duration, text}；
   - time 为盘面时间（HH:MM:SS，北京时间），主要取自「板块异动」，按时间先后；
   - duration 为显示秒数（1–60，默认 8）；
   - text 简短（≤40 字），如「人工智能概念拉升」「券商板块异动」。
3. 只输出一个 JSON 对象：{"marks":[...],"events":[...]}。不要 Markdown 代码块，不要任何解释文字。`;

function buildUserPrompt(summary) {
  return `下面是当日盘面数据摘要：\n\n${summary}\n\n请按系统要求输出 JSON。`;
}

// ---------------------------------------------------------------------------
// LLM 调用（带重试）
// ---------------------------------------------------------------------------

async function callLLM(system, user) {
  const url = `${BASE_URL}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        {role: 'system', content: system},
        {role: 'user', content: user},
      ],
      temperature: 0.4,
      max_tokens: 4096,
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}：${text.slice(0, 300)}`);
  }
  const data = JSON.parse(text);
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM 响应缺少 content');
  return content;
}

async function withRetry(fn) {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= MAX_RETRIES) break;
      const delay = RETRY_DELAY_MS * attempt;
      console.warn(
        `[auto-add] LLM 调用失败（第 ${attempt}/${MAX_RETRIES} 次）：${err.message}；${Math.round(delay / 1000)}s 后重试`,
      );
      await sleep(delay);
    }
  }
  throw lastErr;
}

/** 解析 LLM 返回文本中的 JSON（容忍 Markdown 围栏与前后杂字）。 */
function parseLLMJson(content) {
  let text = String(content ?? '').trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  return JSON.parse(text);
}

// ---------------------------------------------------------------------------
// 归一化（与 merge-marks / merge-events 一致）
// ---------------------------------------------------------------------------

const toList = (value) => (Array.isArray(value) ? value : Array.isArray(value?.marks) ? value.marks : []);

function normalizeMarks(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const name = cleanName(item.name);
    const time = cleanTime(item.time);
    const reason = cleanReason(item.reason);
    if (!name || !time || !reason) continue;
    const key = `${name}|${time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({name, time, reason});
    if (out.length >= MAX_MARKS) break;
  }
  return out;
}

function normalizeEvents(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const time = cleanTime(item.time);
    if (!time) continue;
    const duration = Math.min(60, Math.max(1, Math.round(Number(item.duration) || 8)));
    const text = cleanText(item.text);
    if (!text) continue;
    const key = `${time}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({time, duration, text});
    if (out.length >= MAX_EVENTS) break;
  }
  return out.sort((a, b) => a.time.localeCompare(b.time));
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

const args = parseArgs(process.argv.slice(2));
const dataPath = path.resolve(ROOT, String(args.data || 'data/day.json'));
const outMarksPath = path.resolve(ROOT, String(args['out-marks'] || 'out/marks.json'));
const outEventsPath = path.resolve(ROOT, String(args['out-events'] || 'out/events.json'));

let data;
try {
  data = JSON.parse(await fs.readFile(dataPath, 'utf8'));
} catch (err) {
  console.error(`[auto-add] 读取 ${dataPath} 失败：${err.message}`);
  process.exit(1);
}

let raw = {marks: [], events: []};
if (!API_KEY) {
  console.warn('[auto-add] 未配置 LLM_API_KEY，跳过自动生成，输出空 marks/events');
} else {
  const summary = buildSummary(data);
  console.log(`[auto-add] 模型 ${MODEL} @ ${BASE_URL}，盘面摘要 ${summary.length} 字符，重试 ${MAX_RETRIES} 次`);
  try {
    const content = await withRetry(() => callLLM(SYSTEM_PROMPT, buildUserPrompt(summary)));
    raw = parseLLMJson(content);
  } catch (err) {
    console.error(`[auto-add] LLM 调用重试耗尽：${err.message}`);
    console.warn('[auto-add] 输出空 marks/events，视频仍会正常渲染（不含自动标识）');
    raw = {marks: [], events: []};
  }
}

const knownNames = exactNamesFromData(data);
// 渲染端按精确股票名匹配，先把 LLM 给出的全角/半角差异（如「粤宏远Ａ」vs「粤宏远A」）纠正回当日数据里的名称
const marks = normalizeMarks(toList(raw?.marks)).map((mark) => {
  const exact = knownNames.get(canonicalName(mark.name));
  return exact ? {...mark, name: exact.slice(0, MAX_NAME)} : mark;
});
const events = normalizeEvents(Array.isArray(raw?.events) ? raw.events : []);

// 提示：不在当日数据里的股票不会出现在画面中（与 merge-marks 一致）
if (marks.length > 0) {
  const known = new Set(knownNames.values());
  const missing = marks.map((m) => m.name).filter((name) => !known.has(name));
  if (missing.length > 0) {
    console.warn(`[auto-add] 不在当日数据里（不会出现在画面中）：${missing.join('、')}`);
  }
}

await fs.mkdir(path.dirname(outMarksPath), {recursive: true});
await fs.mkdir(path.dirname(outEventsPath), {recursive: true});
await fs.writeFile(outMarksPath, `${JSON.stringify(marks, null, 2)}\n`, 'utf8');
await fs.writeFile(outEventsPath, `${JSON.stringify(events, null, 2)}\n`, 'utf8');
console.log(`[auto-add] 已写入 ${marks.length} 只标识 -> ${outMarksPath}`);
console.log(`[auto-add] 已写入 ${events.length} 条事件 -> ${outEventsPath}`);
