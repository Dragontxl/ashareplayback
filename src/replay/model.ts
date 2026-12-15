import type {EventCategory, IndicatorSample, MonitorData, StockInfo} from '../types';
import type {CustomEvent, EventMode} from '../config';

export const REPLAY_START = 33600; // 09:20
export const REPLAY_END = 48600; // 15:00（折叠午休后）
export const LUNCH_START = 41400; // 11:30
export const LUNCH_END = 46800; // 13:00
export const LUNCH_GAP = 5400; // 90 分钟
export const CALL_AUCTION_925 = 33900; // 09:25

export const FULL_EVENT_CATS = ['个股涨停', '炸板个股', '个股跌停', '翘板个股'] as const;

export const fold = (t: number) => (t >= LUNCH_END ? t - LUNCH_GAP : t);
export const unfold = (t: number) => (t >= LUNCH_START ? t + LUNCH_GAP : t);

export const formatClock = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
};

/** HH:MM / HH:MM:SS（北京时间）转当天秒数。 */
export const clockSeconds = (value: string) => {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value || '').trim());
  if (!match) return NaN;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
};

export type PlacedCustomEvent = {
  plotTime: number;
  time: string;
  text: string;
  durationSeconds: number;
};

/** 把后台填写的盘面时间映射到折叠午休后的时间轴。 */
export const placeCustomEvents = (
  events: CustomEvent[],
  range: {start: number; end: number},
): PlacedCustomEvent[] => {
  const out: PlacedCustomEvent[] = [];
  for (const event of events) {
    const seconds = clockSeconds(event.time);
    if (!Number.isFinite(seconds)) continue;
    if (seconds > LUNCH_START && seconds < LUNCH_END) continue;
    const plotTime = seconds >= LUNCH_END ? seconds - LUNCH_GAP : seconds;
    if (plotTime < range.start || plotTime > range.end) continue;
    out.push({
      plotTime,
      time: formatClock(seconds),
      text: event.text,
      durationSeconds: event.duration,
    });
  }
  return out.sort((a, b) => a.plotTime - b.plotTime);
};

export const formatDate = (value: string | undefined) => {
  const raw = String(value || '').trim();
  if (/^\d{8}$/.test(raw)) return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  return raw;
};

export const isSTStock = (name: string | undefined) => {
  const n = String(name || '').toUpperCase().replace(/\s/g, '');
  return n.startsWith('ST') || n.startsWith('*ST');
};

export const normalizeStockName = (name: unknown) => String(name || '').replace(/\s/g, '');

const cloneCategory = (cat: EventCategory | undefined): EventCategory => ({
  time: [...(cat?.time || [])],
  event: [...(cat?.event || [])],
  clue: [...(cat?.clue || [])],
});

const cloneEvents = (events: Record<string, EventCategory> | undefined) => {
  const out: Record<string, EventCategory> = {};
  for (const [key, cat] of Object.entries(events || {})) out[key] = cloneCategory(cat);
  return out;
};

/** 从事件时间反推当天零点（与原项目 getEventBaseTime 一致）。 */
export const getEventBaseTime = (data: MonitorData) => {
  const b = Number(data.market?.b ?? data.market?.b ?? 0);
  if (Number.isFinite(b) && b > 0) return b;
  for (const cat of Object.values(data.events || {})) {
    const t = cat?.time?.[0];
    if (typeof t === 'number' && t > 0) {
      // 固定按北京时间取当天秒数，保证 CI（UTC）与本地一致
      const shifted = ((t + 8 * 3600) % 86400 + 86400) % 86400;
      return t - shifted;
    }
  }
  return 0;
};

export const getTimelineItems = (stock: StockInfo | null | undefined) => {
  const items = stock?.limit_timeline?.items;
  return Array.isArray(items) ? items : [];
};

const poolStocks = (data: MonitorData) => [
  ...(data.stockInfo?.info_zt || []),
  ...(data.stockInfo?.info_zb || []),
  ...(data.stockInfo?.info_dt || []),
];

const buildFullTimelineEvents = (data: MonitorData) => {
  const base = data.events;
  if (!base) return cloneEvents(base);
  const si = data.stockInfo;
  if (!si) return cloneEvents(base);

  const byName = new Map<string, {stock: StockInfo; items: ReturnType<typeof getTimelineItems>}>();
  for (const stock of poolStocks(data)) {
    const items = getTimelineItems(stock);
    if (!items.length) continue;
    const name = normalizeStockName(stock.stock_chi_name);
    if (name) byName.set(name, {stock, items});
  }
  if (byName.size === 0) return cloneEvents(base);

  // 保留 base 事件（含每只股票的精确最终状态），同时加入 timeline 的每次切换点。
  // timeline 的最终状态点是检测/取整时间（如 11:27:00），可能比精确最终时间滞后或取整（如 11:26:51），
  // 因此跳过与 base 最终事件同类别且滞后 ≤ FINAL_STATE_TOLERANCE 的 timeline 点，改用精确的 base 时间。
  const result = cloneEvents(base);

  // 原事件的线索按股票名取一次，展开后的每个切换点复用同一线索
  const clueByName = new Map<string, string>();
  for (const key of FULL_EVENT_CATS) {
    const cat = base[key];
    if (!cat) continue;
    cat.event.forEach((e, i) => {
      const n = String(e || '').split(',')[0];
      if (n && !clueByName.has(n)) clueByName.set(n, cat.clue?.[i] || '');
    });
  }

  const statusToCat = (status: number) => {
    if (status === 2) return '炸板个股';
    if (status === 3) return '个股跌停';
    if (status === 4) return '翘板个股';
    return '个股涨停';
  };

  // 每只股票的 base 最终状态（类别 + 精确时间）
  const baseFinal = new Map<string, {cat: string; time: number}[]>();
  for (const key of FULL_EVENT_CATS) {
    const cat = base[key];
    if (!cat) continue;
    for (let i = 0; i < cat.time.length; i++) {
      const n = String(cat.event[i] || '').split(',')[0];
      if (!n || !byName.has(n)) continue;
      const t = Number(cat.time[i]);
      if (!(t > 0)) continue;
      const arr = baseFinal.get(n) || [];
      arr.push({cat: key, time: t});
      baseFinal.set(n, arr);
    }
  }

  const FINAL_STATE_TOLERANCE = 60;
  for (const [name, {items}] of byName) {
    const clue = clueByName.get(name) || '';
    const finals = baseFinal.get(name) || [];
    const sorted = [...items].sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
    for (const item of sorted) {
      const t = Number(item.timestamp);
      const st = Number(item.status);
      if (!t || !st) continue;
      const key = statusToCat(st);
      const target = result[key];
      if (!target) continue;
      // 该点与 base 最终状态同类别且滞后 0–60 秒 → 视为同一次最终事件，用精确 base 时间（跳过 timeline 点）
      const isFinalDup = finals.some(
        (f) => f.cat === key && t - f.time >= 0 && t - f.time <= FINAL_STATE_TOLERANCE,
      );
      if (isFinalDup) continue;
      target.time.push(t);
      target.event.push(name);
      target.clue.push(clue);
    }
  }

  return result;
};

/** 仅最终状态：补一个“翘板”单点（最后一次 status=4 的时间）。 */
const injectBrokenDownFromTimeline = (data: MonitorData) => {
  const base = data.events;
  if (!base) return cloneEvents(base);
  const result = cloneEvents(base);
  const existing = result['翘板个股'];
  const target = existing || {time: [], event: [], clue: []};
  const seen = new Set(target.event.map((e) => String(e || '').split(',')[0]));

  for (const stock of poolStocks(data)) {
    const items = getTimelineItems(stock);
    if (!items.length) continue;
    const name = normalizeStockName(stock.stock_chi_name);
    if (!name || seen.has(name)) continue;
    let lastBreak = 0;
    for (const item of items) {
      const t = Number(item.timestamp);
      const st = Number(item.status);
      if (st === 4 && t > lastBreak) lastBreak = t;
    }
    if (lastBreak > 0) {
      target.time.push(lastBreak);
      target.event.push(name);
      target.clue.push('');
      seen.add(name);
    }
  }
  if (target.time.length > 0) result['翘板个股'] = target;
  return result;
};

export const getEffectiveEvents = (data: MonitorData, mode: EventMode) =>
  mode === 'full' ? buildFullTimelineEvents(data) : injectBrokenDownFromTimeline(data);

/** 回放范围：默认全天，事件/首封时间越界则自动扩展（与原项目一致）。 */
export const getReplayRange = (data: MonitorData, mode: EventMode) => {
  let start = REPLAY_START;
  let end = REPLAY_END;
  const b = getEventBaseTime(data);

  for (const cat of Object.values(data.events || {})) {
    for (const t of cat?.time || []) {
      if (typeof t !== 'number' || t <= 0) continue;
      const plotTime = fold(t - b);
      if (plotTime < start) start = Math.max(33300, plotTime);
      if (plotTime > end) end = Math.min(48900, plotTime);
    }
  }

  if (mode === 'full' && b > 0) {
    for (const stock of poolStocks(data)) {
      for (const item of getTimelineItems(stock)) {
        const t = Number(item.timestamp);
        if (!t) continue;
        const plotTime = fold(t - b);
        if (plotTime < start) start = Math.max(33300, plotTime);
        if (plotTime > end) end = Math.min(48900, plotTime);
      }
    }
  }

  return {start: Math.floor(start), end: Math.ceil(end)};
};

export const getSeries = (data: MonitorData): IndicatorSample[] => {
  const series = data.indicators?.series;
  if (!Array.isArray(series)) return [];
  return [...series]
    .filter((p) => Number(p?.t) > 0)
    .sort((a, b) => Number(a.t) - Number(b.t));
};

type CountPair = {total: number; noST: number};

const countCategory = (
  cat: EventCategory | undefined,
  cutoff: number,
  b: number,
  excludeNames: Set<string> | null,
): CountPair => {
  let total = 0;
  let noST = 0;
  const times = cat?.time || [];
  const names = cat?.event || [];
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (typeof t !== 'number' || t <= 0) continue;
    const name = String(names[i] || '').split(',')[0];
    if (excludeNames && excludeNames.has(name)) continue;
    if (fold(t - b) > cutoff) continue;
    total++;
    if (!isSTStock(name)) noST++;
  }
  return {total, noST};
};

const timelineStatesAt = (data: MonitorData, cutoff: number, b: number) => {
  const map = new Map<string, number>();
  const seen = new Set<string>();
  for (const stock of poolStocks(data)) {
    const items = getTimelineItems(stock);
    if (!items.length) continue;
    const name = normalizeStockName(stock.stock_chi_name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    let last = 0;
    for (const item of items) {
      const t = Number(item.timestamp);
      const st = Number(item.status);
      if (!t || !st) continue;
      if (fold(t - b) <= cutoff + 0.001) last = st;
    }
    map.set(name, last);
  }
  return map;
};

export type DisplayIndicators = {
  turnover: string;
  turnoverChange: string;
  riseCount: string;
  fallCount: string;
  limitUpDisplay: string;
  limitDownDisplay: string;
  brokenCountDisplay: string;
  brokenRatioDisplay: string;
  rising: boolean;
  falling: boolean;
};

const numeric = (value: unknown, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const fmtPair = (noST: number, total: number) => (total === 0 ? '--' : `${noST}（${total}）`);

export const getFinalIndicators = (data: MonitorData, excludeST: boolean): DisplayIndicators => {
  const ind = data.indicators || {};
  const numericOr = (value: unknown, fallback: number) => {
    const n = Number(value);
    return Number.isFinite(n) && value !== '' && value != null ? n : fallback;
  };
  const upTotal = numeric(ind.limit_up_count);
  const upNoST = numericOr(ind.limit_up_count_no_st, upTotal);
  const downTotal = numeric(ind.limit_down_count);
  const downNoST = numericOr(ind.limit_down_count_no_st, downTotal);
  const brokenTotal = numeric(ind.limit_up_broken_count);
  const brokenNoST = numericOr(ind.limit_up_broken_count_no_st, brokenTotal);
  const ratio = numeric(ind.limit_up_broken_ratio);
  const ratioNoST = numericOr(ind.limit_up_broken_ratio_no_st, ratio);
  const turnover = String(ind.turnover ?? '--') || '--';
  const turnoverChange = String(ind.turnover_change ?? '--') || '--';

  return {
    turnover,
    turnoverChange,
    riseCount: String(ind.rise_count ?? '--'),
    fallCount: String(ind.fall_count ?? '--'),
    limitUpDisplay: excludeST ? String(upNoST || '--') : fmtPair(upNoST, upTotal),
    limitDownDisplay: excludeST ? String(downNoST || '--') : fmtPair(downNoST, downTotal),
    brokenCountDisplay: excludeST ? String(brokenNoST || '--') : fmtPair(brokenNoST, brokenTotal),
    brokenRatioDisplay:
      ratio > 0
        ? excludeST
          ? `${(ratioNoST * 100).toFixed(2)}%`
          : `${(ratioNoST * 100).toFixed(2)}%（${(ratio * 100).toFixed(2)}%）`
        : '--',
    rising: numeric(ind.rise_count) >= numeric(ind.fall_count),
    falling: numeric(ind.rise_count) < numeric(ind.fall_count),
  };
};

export const getIndicatorsAt = (
  data: MonitorData,
  mode: EventMode,
  cutoff: number,
  range: {start: number; end: number},
  excludeST: boolean,
): DisplayIndicators => {
  // 播到终点时直接显示收盘指标，与统计口径完全一致
  if (cutoff >= range.end - 0.5) return getFinalIndicators(data, excludeST);

  const ind = data.indicators || {};
  const b = getEventBaseTime(data);
  const events = data.events || {};
  const hasSeries = getSeries(data).length > 0;

  let up: CountPair;
  let broken: CountPair;
  let down: CountPair;

  if (mode === 'full') {
    const states = timelineStatesAt(data, cutoff, b);
    const hasTl = new Set(states.keys());
    let upT = 0;
    let upN = 0;
    let brT = 0;
    let brN = 0;
    let dtT = 0;
    let dtN = 0;
    for (const [name, st] of states) {
      if (st === 1) {
        upT++;
        if (!isSTStock(name)) upN++;
      } else if (st === 2) {
        brT++;
        if (!isSTStock(name)) brN++;
      } else if (st === 3) {
        dtT++;
        if (!isSTStock(name)) dtN++;
      }
    }
    const upBase = countCategory(events['个股涨停'], cutoff, b, hasTl);
    const brBase = countCategory(events['炸板个股'], cutoff, b, hasTl);
    const dtBase = countCategory(events['个股跌停'], cutoff, b, hasTl);
    up = {total: upT + upBase.total, noST: upN + upBase.noST};
    broken = {total: brT + brBase.total, noST: brN + brBase.noST};
    down = {total: dtT + dtBase.total, noST: dtN + dtBase.noST};
  } else {
    up = countCategory(events['个股涨停'], cutoff, b, null);
    broken = countCategory(events['炸板个股'], cutoff, b, null);
    down = countCategory(events['个股跌停'], cutoff, b, null);
  }

  const ratio = up.total + broken.total > 0 ? broken.total / (up.total + broken.total) : 0;
  const ratioNoST = up.noST + broken.noST > 0 ? broken.noST / (up.noST + broken.noST) : 0;

  let sample: IndicatorSample | null = null;
  if (hasSeries) {
    for (const point of getSeries(data)) {
      if (fold(Number(point.t) - b) <= cutoff + 0.001) sample = point;
      else break;
    }
  }

  const sampleRise = sample ? String(sample.r) : hasSeries ? '--' : String(ind.rise_count ?? '--');
  const sampleFall = sample ? String(sample.f) : hasSeries ? '--' : String(ind.fall_count ?? '--');
  const turnover = hasSeries
    ? sample?.a || '--'
    : String(ind.turnover ?? '--') || '--';
  const turnoverChange = hasSeries
    ? sample?.c || '--'
    : String(ind.turnover_change ?? '--') || '--';

  return {
    turnover,
    turnoverChange,
    riseCount: sampleRise,
    fallCount: sampleFall,
    limitUpDisplay: excludeST ? String(up.noST || '--') : fmtPair(up.noST, up.total),
    limitDownDisplay: excludeST ? String(down.noST || '--') : fmtPair(down.noST, down.total),
    brokenCountDisplay: excludeST ? String(broken.noST || '--') : fmtPair(broken.noST, broken.total),
    brokenRatioDisplay:
      ratio > 0
        ? excludeST
          ? `${(ratioNoST * 100).toFixed(2)}%`
          : `${(ratioNoST * 100).toFixed(2)}%（${(ratio * 100).toFixed(2)}%）`
        : '--',
    rising: up.total >= down.total,
    falling: up.total < down.total,
  };
};

// ---------------------------------------------------------------------------
// 图表几何与事件布局
// ---------------------------------------------------------------------------

export type ChartGeometry = {
  left: number;
  top: number;
  width: number;
  height: number;
  baseY: number;
  minY: number;
  maxY: number;
  xOf: (plotTime: number) => number;
  yOf: (change: number) => number;
};

export const getYRange = (data: MonitorData) => {
  const changes = (data.market?.changes || []).filter((n) => Number.isFinite(n));
  if (changes.length === 0) return {minY: -2, maxY: 2};
  const min = Math.min(...changes);
  const max = Math.max(...changes);
  const maxDist = Math.max(0 - min, max - 0);
  const padding = maxDist * 0.1;
  return {minY: -(maxDist + padding), maxY: maxDist + padding};
};

export const makeGeometry = (
  layout: {left: number; top: number; width: number; height: number},
  range: {start: number; end: number},
  data: MonitorData,
): ChartGeometry => {
  const {minY, maxY} = getYRange(data);
  const span = Math.max(1, range.end - range.start);
  const y = (change: number) => layout.top + ((maxY - change) / (maxY - minY)) * layout.height;
  return {
    ...layout,
    minY,
    maxY,
    baseY: y(0),
    xOf: (plotTime: number) => layout.left + ((plotTime - range.start) / span) * layout.width,
    yOf: y,
  };
};

export type LaidOutEvent = {
  category: string;
  name: string;
  clue: string;
  plotTime: number;
  labelTime: string;
  x: number;
  y: number;
  side: 'up' | 'down';
  globalIndex: number;
  special925: boolean;
};

export type TimeLabel = {x: number; text: string; plotTime: number};

export type EventLayout = {
  points: LaidOutEvent[];
  labels: TimeLabel[];
};

export const layoutEvents = (
  events: Record<string, EventCategory>,
  range: {start: number; end: number},
  geometry: ChartGeometry,
  b: number,
): EventLayout => {
  type RawPoint = {
    category: string;
    name: string;
    clue: string;
    internalTime: number;
    plotTime: number;
    seq: number;
  };

  const raw: RawPoint[] = [];
  const categoryOrder = new Map(
    ['板块异动', '个股涨停', '个股跌停', '炸板个股', '翘板个股'].map((c, i) => [c, i]),
  );

  for (const [category, cat] of Object.entries(events)) {
    const times = cat?.time || [];
    const names = cat?.event || [];
    const clues = cat?.clue || [];
    for (let i = 0; i < times.length; i++) {
      const rawTime = Number(times[i]);
      if (!Number.isFinite(rawTime) || rawTime <= 0) continue;
      const internalTime = rawTime - b;
      if (internalTime > LUNCH_START && internalTime < LUNCH_END) continue;
      const plotTime = internalTime >= LUNCH_END ? internalTime - LUNCH_GAP : internalTime;
      if (plotTime < range.start || plotTime > range.end) continue;
      raw.push({
        category,
        name: String(names[i] || '').split(',')[0] || String(names[i] || ''),
        clue: String(clues[i] || ''),
        internalTime,
        plotTime,
        seq: (categoryOrder.get(category) ?? 99) * 100000 + i,
      });
    }
  }

  raw.sort((a, b2) => a.plotTime - b2.plotTime || a.seq - b2.seq);

  const special: RawPoint[] = [];
  const others: RawPoint[] = [];
  for (const point of raw) {
    if (Math.abs(point.plotTime - CALL_AUCTION_925) < 10) special.push(point);
    else others.push(point);
  }

  const points: LaidOutEvent[] = [];
  const labels: TimeLabel[] = [];
  const labelKeys = new Set<string>();
  const addLabel = (x: number, text: string, plotTime: number) => {
    const key = `${Math.round(x * 10)}|${text}`;
    if (labelKeys.has(key)) return;
    labelKeys.add(key);
    labels.push({x, text, plotTime});
  };

  // 09:25 集合竞价事件：50 秒内水平摊开，再按屏幕 x 分组垂直分散
  if (special.length > 0) {
    const n = special.length;
    const distributed = special.map((point, index) => {
      const offset = n === 1 ? 0 : (index * 50) / (n - 1);
      const distributedTime = CALL_AUCTION_925 + offset;
      return {
        ...point,
        distributedTime,
        x: Math.round(geometry.xOf(distributedTime)),
        y: geometry.baseY,
        globalIndex: raw.indexOf(point),
      };
    });

    const tolerance = 10;
    const spacing = 35;
    const groups = new Map<number, typeof distributed>();
    for (const point of distributed) {
      const key = Math.round(point.x / tolerance) * tolerance;
      const list = groups.get(key) || [];
      list.push(point);
      groups.set(key, list);
    }

    for (const group of groups.values()) {
      if (group.length <= 1) continue;
      group.forEach((point, index) => {
        const offset = (index - (group.length - 1) / 2) * spacing;
        point.y = geometry.baseY + offset;
      });
    }

    for (const point of distributed) {
      const y = Math.min(
        geometry.top + geometry.height - 18,
        Math.max(geometry.top + 18, point.y),
      );
      points.push({
        category: point.category,
        name: point.name,
        clue: point.clue,
        plotTime: point.distributedTime,
        labelTime: '09:25',
        x: point.x,
        y,
        side: point.globalIndex % 2 === 0 ? 'up' : 'down',
        globalIndex: point.globalIndex,
        special925: true,
      });
    }

    // 09:25 的每个点只差几秒，逐点时间标签会糊成一团；合并成一个集合竞价标签。
    addLabel(geometry.xOf(CALL_AUCTION_925 + 25), '09:25 集合竞价', CALL_AUCTION_925 + 25);
  }

  // 其他时间点：同一秒的事件按原项目的规则上下错开
  const byTime = new Map<number, RawPoint[]>();
  for (const point of others) {
    const list = byTime.get(point.plotTime) || [];
    list.push(point);
    byTime.set(point.plotTime, list);
  }

  for (const [plotTime, group] of byTime) {
    const x = Math.round(geometry.xOf(plotTime));
    group.forEach((point, index) => {
      const total = group.length;
      let yOffset = 0;
      if (total === 1) yOffset = 0;
      else if (total === 2) yOffset = index === 0 ? 1 : -1;
      else if (total === 3) yOffset = index === 0 ? 1.5 : index === 1 ? -1.5 : 0;
      else {
        const sign = index % 2 === 0 ? 1 : -1;
        yOffset = sign * (1 + Math.floor(index / 2) * 0.5);
      }
      const y = Math.min(
        geometry.top + geometry.height - 18,
        Math.max(geometry.top + 18, geometry.baseY + yOffset * 35),
      );
      const globalIndex = raw.indexOf(point);
      points.push({
        category: point.category,
        name: point.name,
        clue: point.clue,
        plotTime,
        labelTime: formatClock(point.internalTime),
        x,
        y,
        side: globalIndex % 2 === 0 ? 'up' : 'down',
        globalIndex,
        special925: false,
      });
      addLabel(x, formatClock(point.internalTime), plotTime);
    });
  }

  points.sort((a, b2) => a.plotTime - b2.plotTime || a.globalIndex - b2.globalIndex);
  return {points, labels};
};

// ---------------------------------------------------------------------------
// 分时线与当前指数
// ---------------------------------------------------------------------------

export type LineSegment = {x: number; y: number}[];

export const getMarketSeries = (data: MonitorData) => {
  const market = data.market;
  const changes = market?.changes || [];
  const b = getEventBaseTime(data);
  const times = market?.time_init1 || [];
  const forms = market?.time_init1_form || [];
  const out: {plotTime: number; internalTime: number; change: number; value?: number}[] = [];

  for (let i = 0; i < changes.length; i++) {
    const change = Number(changes[i]);
    if (!Number.isFinite(change)) continue;
    let form = Number(forms[i]);
    let internal = form;
    if (!Number.isFinite(form)) {
      const raw = Number(times[i]);
      if (!Number.isFinite(raw)) continue;
      internal = raw - b;
      form = internal >= LUNCH_END ? internal - LUNCH_GAP : internal;
    }
    out.push({
      plotTime: form,
      internalTime: internal,
      change,
      value: market?.datas?.[i],
    });
  }
  return out;
};

export const getIndexAtCutoff = (
  data: MonitorData,
  cutoff: number,
): {change: number; value: number; plotTime: number} | null => {
  const series = getMarketSeries(data);
  let last: (typeof series)[number] | null = null;
  for (const point of series) {
    if (point.plotTime <= cutoff + 0.001) last = point;
    else break;
  }
  if (!last) return null;
  const prevClose = Number(data.market?.prevClose || 0);
  const value =
    Number.isFinite(Number(last.value)) && Number(last.value) > 0
      ? Number(last.value)
      : prevClose > 0
        ? prevClose * (1 + last.change / 100)
        : 0;
  return {change: last.change, value, plotTime: last.plotTime};
};

export const getVisibleMarketSegments = (
  data: MonitorData,
  cutoff: number,
  range: {start: number; end: number},
  geometry: ChartGeometry,
): LineSegment[] => {
  const points = getMarketSeries(data).filter(
    (p) => p.plotTime >= range.start && p.plotTime <= range.end && p.plotTime <= cutoff + 0.001,
  );
  const segments: LineSegment[] = [];
  let current: LineSegment = [];
  let prevInternal = -1;

  for (const point of points) {
    if (prevInternal > 0 && point.internalTime - prevInternal > 600) {
      if (current.length > 0) segments.push(current);
      current = [];
    }
    current.push({x: geometry.xOf(point.plotTime), y: geometry.yOf(point.change)});
    prevInternal = point.internalTime;
  }
  if (current.length > 0) segments.push(current);

  return segments;
};

export const getMarketDots = (
  data: MonitorData,
  cutoff: number,
  range: {start: number; end: number},
  geometry: ChartGeometry,
) => {
  const all = getMarketSeries(data);
  const dots: {x: number; y: number}[] = [];
  for (let i = 0; i < all.length; i += 10) {
    const point = all[i];
    if (point.plotTime < range.start || point.plotTime > range.end) continue;
    if (point.plotTime > cutoff + 0.001) continue;
    dots.push({x: geometry.xOf(point.plotTime), y: geometry.yOf(point.change)});
  }
  return dots;
};

export const calculateOptimalInterval = (range: number, targetDivisions: number) => {
  const rough = range / Math.max(1, targetDivisions);
  const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(rough, 1e-9))));
  let interval = rough / magnitude;
  if (interval < 1.5) interval = 1;
  else if (interval < 3) interval = 2;
  else if (interval < 7) interval = 5;
  else interval = 10;
  return interval * magnitude;
};
