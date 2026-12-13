#!/usr/bin/env node
/**
 * 合并「后台保存的盘中事件」与「本次运行临时提交的盘中事件」。
 *
 * 用法：
 *   node scripts/merge-events.mjs --file config/events.json --out out/events.json
 *   REPLAY_EVENTS='[{"time":"10:25:30","duration":8,"text":"券商异动"}]' \
 *     node scripts/merge-events.mjs --file config/events.json --out out/events.json
 *
 * 规则：按「盘面时间 + 文案」去重，时间统一成 HH:MM:SS，显示时长 1–60 秒，最多 20 条。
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
const MAX_EVENTS = 20;
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

const readJson = async (file) => {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
};

const toList = (value) =>
  Array.isArray(value) ? value : Array.isArray(value?.events) ? value.events : [];

const normalize = (list) => {
  const out = new Map();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const match = TIME_RE.exec(String(item.time ?? '').trim());
    if (!match) continue;
    const time = `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
    const duration = Math.min(60, Math.max(1, Math.round(Number(item.duration) || 8)));
    const text = String(item.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!text) continue;
    out.set(`${time}|${text}`, {time, duration, text});
  }
  return [...out.values()].sort((a, b) => a.time.localeCompare(b.time)).slice(0, MAX_EVENTS);
};

const base = normalize(toList(await readJson(path.resolve(ROOT, String(args.file || 'config/events.json')))));

const inlineRaw = String(args.inline ?? process.env.REPLAY_EVENTS ?? '').trim();
let inline = [];
if (inlineRaw) {
  try {
    inline = normalize(toList(JSON.parse(inlineRaw)));
  } catch (err) {
    console.warn(`[events] 临时盘中事件不是合法 JSON，已忽略：${err.message}`);
  }
}

const merged = normalize([...base, ...inline]);

const outPath = path.resolve(ROOT, String(args.out || 'out/events.json'));
await fs.mkdir(path.dirname(outPath), {recursive: true});
await fs.writeFile(outPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
console.log(`[events] 已写入 ${merged.length} 条 -> ${outPath}`);
