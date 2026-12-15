import type {CalculateMetadataFunction} from 'remotion';
import {BGM_TRACKS, DEFAULT_BGM, isKnownBgm} from './audio';

export type EventMode = 'full' | 'final';

/** 管理员在后台维护的标识股票：名称 + 盘面时间 + 标识内容。 */
export type StockMark = {
  name: string;
  /** 盘面时间 HH:MM:SS（北京时间），标识显示在该时间点对应的股票名下/上方 */
  time: string;
  reason: string;
};

/** 管理员添加的盘中事件：盘面时间 + 播放显示时长 + 文案。 */
export type CustomEvent = {
  /** 盘面时间 HH:MM:SS（北京时间） */
  time: string;
  /** 显示时长（播放秒数） */
  duration: number;
  text: string;
};

export type ReplayProps = {
  /** full = 完整切换（展开 limit_timeline 的每一次封板/炸板），final = 仅最终状态 */
  eventMode: EventMode;
  /** 视频总时长（秒），包含片头与片尾停留 */
  durationInSeconds: number;
  fps: number;
  width: number;
  height: number;
  /** 片头淡入时长（秒） */
  introSeconds: number;
  /** 收盘后停留时长（秒） */
  outroSeconds: number;
  excludeST: boolean;
  /** 标识股票：必须在画面中出现，并在股票名上方/下方显示原因 */
  marks: StockMark[];
  /** 背景音乐文件名（public/bgm 下），空字符串 = 静音 */
  bgm: string;
  /** 盘中事件：按盘面时间显示在画面上 */
  customEvents: CustomEvent[];
};

export const defaultProps: ReplayProps = {
  eventMode: 'full',
  durationInSeconds: 180,
  fps: 30,
  width: 1920,
  height: 1080,
  introSeconds: 1.2,
  outroSeconds: 2.6,
  excludeST: false,
  marks: [],
  bgm: DEFAULT_BGM,
  customEvents: [],
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const toNumber = (value: unknown, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

export const MAX_MARKS = 30;
export const MAX_MARK_NAME = 20;
export const MAX_MARK_REASON = 24;

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

/** 归一化标识股票：名称 + 盘面时间 + 标识内容，去重、截断，保证 props 可序列化且确定。 */
export const normalizeMarks = (input: unknown): StockMark[] => {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: StockMark[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const name = String(raw.name ?? '').replace(/\s/g, '').slice(0, MAX_MARK_NAME);
    if (!name) continue;
    const match = TIME_RE.exec(String(raw.time ?? '').trim());
    if (!match) continue;
    const time = `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
    const reason = String(raw.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_MARK_REASON);
    if (!reason) continue;
    const key = `${name}|${time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({name, time, reason});
    if (out.length >= MAX_MARKS) break;
  }
  return out;
};

export const MAX_CUSTOM_EVENTS = 20;
export const MAX_EVENT_TEXT = 40;
export const MAX_EVENT_DURATION = 60;

/** 归一化盘中事件：时间转 HH:MM:SS，时长 1–60 秒，文案去空白并截断。 */
export const normalizeCustomEvents = (input: unknown): CustomEvent[] => {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: CustomEvent[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const match = TIME_RE.exec(String(raw.time ?? '').trim());
    if (!match) continue;
    const time = `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
    const duration = Math.round(clamp(toNumber(raw.duration, 8), 1, MAX_EVENT_DURATION));
    const text = String(raw.text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_EVENT_TEXT);
    if (!text) continue;
    const key = `${time}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({time, duration, text});
    if (out.length >= MAX_CUSTOM_EVENTS) break;
  }
  return out.sort((a, b) => a.time.localeCompare(b.time));
};

export const resolveProps = (input: Partial<ReplayProps> | undefined): ReplayProps => {
  const p = {...defaultProps, ...(input || {})};
  const bgm = String(p.bgm ?? '');
  return {
    eventMode: p.eventMode === 'final' ? 'final' : 'full',
    durationInSeconds: clamp(toNumber(p.durationInSeconds, defaultProps.durationInSeconds), 3, 3600),
    fps: Math.round(clamp(toNumber(p.fps, defaultProps.fps), 1, 60)),
    width: Math.round(clamp(toNumber(p.width, defaultProps.width), 640, 3840)),
    height: Math.round(clamp(toNumber(p.height, defaultProps.height), 360, 2160)),
    introSeconds: clamp(toNumber(p.introSeconds, defaultProps.introSeconds), 0, 10),
    outroSeconds: clamp(toNumber(p.outroSeconds, defaultProps.outroSeconds), 0, 15),
    excludeST: p.excludeST === true,
    marks: normalizeMarks(p.marks),
    bgm: bgm && isKnownBgm(bgm) ? bgm : bgm ? BGM_TRACKS[0].file : '',
    customEvents: normalizeCustomEvents(p.customEvents),
  };
};

export const calculateMetadata: CalculateMetadataFunction<ReplayProps> = ({props}) => {
  const resolved = resolveProps(props);
  return {
    props: resolved,
    fps: resolved.fps,
    width: resolved.width,
    height: resolved.height,
    durationInFrames: Math.max(1, Math.round(resolved.durationInSeconds * resolved.fps)),
  };
};
