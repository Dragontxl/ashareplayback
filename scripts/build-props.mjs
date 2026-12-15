#!/usr/bin/env node
/**
 * 把命令行参数/环境变量转换成 Remotion 的 inputProps。
 *
 * 用法：
 *   node scripts/build-props.mjs --mode full --duration 180 --fps 30 --resolution 1080p
 *   node scripts/build-props.mjs --mode final --duration 90 --fps 60 --width 1280 --height 720
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

function pick(name, envName, fallback) {
  const v = args[name] ?? process.env[envName];
  return v == null || v === '' ? fallback : v;
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

const mode = String(pick('mode', 'REPLAY_MODE', 'full')).toLowerCase();
if (!['full', 'final'].includes(mode)) {
  throw new Error(`--mode 只能是 full（完整切换）或 final（仅最终状态），收到: ${mode}`);
}

const resolution = String(pick('resolution', 'REPLAY_RESOLUTION', '1080p')).toLowerCase();
const sizePresets = {
  '720p': [1280, 720],
  '1080p': [1920, 1080],
  '1440p': [2560, 1440],
  '4k': [3840, 2160],
};
let width = Number(pick('width', 'REPLAY_WIDTH', 0)) || 0;
let height = Number(pick('height', 'REPLAY_HEIGHT', 0)) || 0;
if (!width || !height) {
  const preset = sizePresets[resolution] || sizePresets['1080p'];
  width = preset[0];
  height = preset[1];
}
width = Math.round(clampNumber(width, 640, 3840, 1920));
height = Math.round(clampNumber(height, 360, 2160, 1080));

const fps = Math.round(clampNumber(pick('fps', 'REPLAY_FPS', 30), 1, 60, 30));
const durationInSeconds = clampNumber(pick('duration', 'REPLAY_DURATION', 180), 3, 3600, 180);
const introSeconds = clampNumber(pick('intro', 'REPLAY_INTRO', 1.2), 0, 10, 1.2);
const outroSeconds = clampNumber(pick('outro', 'REPLAY_OUTRO', 2.6), 0, 15, 2.6);
const excludeST = String(pick('exclude-st', 'REPLAY_EXCLUDE_ST', 'false')) === 'true';

const MAX_MARKS = 30;
const MAX_MARK_NAME = 20;
const MAX_MARK_REASON = 24;

function normalizeMarks(input) {
  const list = Array.isArray(input) ? input : Array.isArray(input?.marks) ? input.marks : [];
  const seen = new Set();
  const out = [];
  const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name ?? '').replace(/\s/g, '').slice(0, MAX_MARK_NAME);
    if (!name) continue;
    // 盘面时间 HH:MM:SS 是定位标识的锚点，必须保留（Chart.tsx 用 mark.time 找最近事件点）。
    const match = TIME_RE.exec(String(item.time ?? '').trim());
    if (!match) continue;
    const time = `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
    const reason = String(item.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_MARK_REASON);
    if (!reason) continue;
    const key = `${name}|${time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({name, time, reason});
    if (out.length >= MAX_MARKS) break;
  }
  return out;
}

async function loadMarks(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return [];
  const asJson =
    raw.startsWith('[') || raw.startsWith('{')
      ? raw
      : await fs.readFile(path.resolve(process.cwd(), raw), 'utf8');
  return normalizeMarks(JSON.parse(asJson));
}

const MAX_EVENTS = 20;
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

function normalizeCustomEvents(input) {
  const list = Array.isArray(input) ? input : Array.isArray(input?.events) ? input.events : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const match = TIME_RE.exec(String(item.time ?? '').trim());
    if (!match) continue;
    const time = `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
    const duration = Math.round(clampNumber(item.duration, 1, 60, 8));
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

async function loadCustomEvents(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return [];
  const asJson =
    raw.startsWith('[') || raw.startsWith('{')
      ? raw
      : await fs.readFile(path.resolve(process.cwd(), raw), 'utf8');
  return normalizeCustomEvents(JSON.parse(asJson));
}

let eventsArg = pick('events', 'REPLAY_EVENTS', '');
if (!eventsArg) {
  const fallback = path.join(ROOT, 'config/events.json');
  if (await fs.access(fallback).then(() => true, () => false)) eventsArg = fallback;
}
let customEvents = [];
try {
  customEvents = await loadCustomEvents(eventsArg);
} catch (err) {
  console.warn(`[props] 读取盘中事件失败：${err.message}，按空列表处理`);
}

let marksArg = pick('marks', 'REPLAY_MARKS', '');
if (!marksArg) {
  const fallback = path.join(ROOT, 'config/marks.json');
  if (await fs.access(fallback).then(() => true, () => false)) marksArg = fallback;
}
let marks = [];
try {
  marks = await loadMarks(marksArg);
} catch (err) {
  console.warn(`[props] 读取标识股票失败：${err.message}，按空列表处理`);
}

const bgmArg = String(pick('bgm', 'REPLAY_BGM', 'StarSky-TwoStepsFromHell.mp3')).trim();
const bgmDir = path.join(ROOT, 'public/bgm');
const bgmFiles = await fs.readdir(bgmDir).catch(() => []);
let bgm = '';
if (bgmArg && bgmArg !== 'none' && bgmArg !== 'silent') {
  if (bgmFiles.includes(bgmArg)) bgm = bgmArg;
  else console.warn(`[props] public/bgm 下没有 ${bgmArg}，回退到 StarSky-TwoStepsFromHell.mp3`);
}
if (!bgm && bgmArg !== 'none' && bgmArg !== 'silent' && bgmFiles.includes('StarSky-TwoStepsFromHell.mp3')) {
  bgm = 'StarSky-TwoStepsFromHell.mp3';
}

const props = {
  eventMode: mode,
  durationInSeconds,
  fps,
  width,
  height,
  introSeconds,
  outroSeconds,
  excludeST,
  marks,
  bgm,
  customEvents,
};

let date = '';
try {
  const data = JSON.parse(await fs.readFile(path.join(ROOT, 'data/day.json'), 'utf8'));
  date = data?.meta?.date || data?.tradeDate || '';
  if (marks.length > 0) {
    const known = new Set();
    for (const pool of ['info_zt', 'info_dt', 'info_zb']) {
      for (const stock of data?.stockInfo?.[pool] || []) {
        const name = String(stock?.stock_chi_name || '').replace(/\s/g, '');
        if (name) known.add(name);
      }
    }
    for (const cat of Object.values(data?.events || {})) {
      for (const raw of cat?.event || []) {
        const name = String(raw || '').split(',')[0].replace(/\s/g, '');
        if (name) known.add(name);
      }
    }
    const missing = marks.map((m) => m.name).filter((name) => !known.has(name));
    if (missing.length > 0) {
      console.warn(`[props] 这些标识股票不在当日数据里，画面中不会出现：${missing.join('、')}`);
    }
  }
} catch {
  // 本地还没抓数据时允许先生成 props，Remotion 会在启动时提示缺数据
}

const outPath = path.resolve(ROOT, String(pick('out', 'REPLAY_PROPS_OUT', 'out/props.json')));
await fs.mkdir(path.dirname(outPath), {recursive: true});
await fs.writeFile(outPath, `${JSON.stringify(props, null, 2)}\n`, 'utf8');

const durationInFrames = Math.max(1, Math.round(durationInSeconds * fps));
const previewFrame = Math.min(durationInFrames - 1, Math.round(durationInFrames * 0.62));
const safeDate = date || 'day';
const videoName = `replay-${safeDate}-${mode}-${height}p.mp4`;

const metaPath = outPath.replace(/\.json$/i, '') + '.meta.json';
const meta = {
  date: safeDate,
  mode,
  width,
  height,
  fps,
  durationInSeconds,
  durationInFrames,
  previewFrame,
  videoName,
  bgm,
  marks,
  customEvents,
  propsPath: path.relative(ROOT, outPath).replace(/\\/g, '/'),
  metaPath: path.relative(ROOT, metaPath).replace(/\\/g, '/'),
};
await fs.writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

console.log(JSON.stringify({props, outPath, metaPath, ...meta}, null, 2));
