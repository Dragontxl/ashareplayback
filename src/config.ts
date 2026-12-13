import type {CalculateMetadataFunction} from 'remotion';
import {BGM_TRACKS, DEFAULT_BGM, isKnownBgm} from './audio';

export type EventMode = 'full' | 'final';

/** 管理员在后台维护的标识股票：名称 + 标识原因。 */
export type StockMark = {
  name: string;
  reason: string;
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

/** 归一化标识股票：去空白、去重、截断长度，保证 props 可序列化且确定。 */
export const normalizeMarks = (input: unknown): StockMark[] => {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: StockMark[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const name = String(raw.name ?? '').replace(/\s/g, '').slice(0, MAX_MARK_NAME);
    if (!name || seen.has(name)) continue;
    const reason = String(raw.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_MARK_REASON);
    if (!reason) continue;
    seen.add(name);
    out.push({name, reason});
    if (out.length >= MAX_MARKS) break;
  }
  return out;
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
