#!/usr/bin/env node
/**
 * 合并「后台保存的标识股票」与「本次运行临时提交的标识股票」。
 *
 * 用法：
 *   node scripts/merge-marks.mjs --file config/marks.json --out out/marks.json
 *   REPLAY_MARKS='[{"name":"西安饮食","reason":"三连板龙头"}]' \
 *     node scripts/merge-marks.mjs --file config/marks.json --out out/marks.json
 *
 * 规则：
 *   - 两个来源按股票名合并，临时提交的同名股票覆盖仓库里的原因；
 *   - 股票名去掉空白，原因合并空白，长度截断，最多 30 只；
 *   - 输出始终是数组，供 build-props.mjs --marks 使用。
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
const MAX_MARKS = 30;
const MAX_NAME = 20;
const MAX_REASON = 24;

const cleanName = (value) => String(value ?? '').replace(/\s/g, '').slice(0, MAX_NAME);
const cleanReason = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_REASON);

const readJson = async (file) => {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
};

const toList = (value) =>
  Array.isArray(value) ? value : Array.isArray(value?.marks) ? value.marks : [];

const baseList = toList(await readJson(path.resolve(ROOT, String(args.file || 'config/marks.json'))));
const inlineRaw = String(args.inline ?? process.env.REPLAY_MARKS ?? '').trim();
let inlineList = [];
if (inlineRaw) {
  try {
    inlineList = toList(JSON.parse(inlineRaw));
  } catch (err) {
    console.warn(`[marks] 临时标识不是合法 JSON，已忽略：${err.message}`);
  }
}

const merged = new Map();
for (const item of baseList) {
  const name = cleanName(item?.name);
  const reason = cleanReason(item?.reason);
  if (name && reason) merged.set(name, reason);
}
for (const item of inlineList) {
  const name = cleanName(item?.name);
  const reason = cleanReason(item?.reason);
  if (name && reason) merged.set(name, reason);
}

const marks = [...merged.entries()].slice(0, MAX_MARKS).map(([name, reason]) => ({name, reason}));

if (marks.length > 0) {
  const data = await readJson(path.resolve(ROOT, String(args.data || 'data/day.json')));
  if (data) {
    const known = new Set();
    for (const pool of ['info_zt', 'info_dt', 'info_zb']) {
      for (const stock of data?.stockInfo?.[pool] || []) {
        const name = cleanName(stock?.stock_chi_name);
        if (name) known.add(name);
      }
    }
    for (const cat of Object.values(data?.events || {})) {
      for (const raw of cat?.event || []) {
        const name = cleanName(String(raw || '').split(',')[0]);
        if (name) known.add(name);
      }
    }
    const missing = marks.map((m) => m.name).filter((name) => !known.has(name));
    if (missing.length > 0) {
      console.warn(`[marks] 不在当日数据里（不会出现在画面中）：${missing.join('、')}`);
    }
  }
}

const outPath = path.resolve(ROOT, String(args.out || 'out/marks.json'));
await fs.mkdir(path.dirname(outPath), {recursive: true});
await fs.writeFile(outPath, `${JSON.stringify(marks, null, 2)}\n`, 'utf8');
console.log(`[marks] 已写入 ${marks.length} 只 -> ${outPath}`);
