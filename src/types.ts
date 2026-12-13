/**
 * 与原项目 GetStockMonitorDataByDate 返回值对齐的数据结构。
 * 数据由 scripts/fetch-data.mjs 生成到 data/day.json。
 */

export type EventCategory = {
  time: number[];
  event: string[];
  clue: string[];
};

export type TimelineItem = {
  timestamp: number;
  status: number; // 1 封板 / 2 炸板 / 3 跌停 / 4 翘板
};

export type StockInfo = {
  stock_chi_name?: string;
  symbol?: string;
  first_limit_up?: number;
  last_limit_up?: number;
  last_break_limit_up?: number;
  limit_down_days?: number;
  surge_reason?: {
    related_plates?: Array<{plate_name?: string; plate_reason?: string}>;
    stock_reason?: string;
  };
  limit_timeline?: {items?: TimelineItem[]};
  [key: string]: unknown;
};

export type StockPools = {
  info_zt: StockInfo[];
  info_dt: StockInfo[];
  info_zb: StockInfo[];
};

export type IndicatorSample = {
  t: number;
  r: number;
  f: number;
  a?: string;
  c?: string;
};

export type Indicators = {
  turnover?: string;
  turnover_change?: string;
  rise_count?: number;
  fall_count?: number;
  limit_up_count?: number;
  limit_up_count_no_st?: number;
  limit_down_count?: number;
  limit_down_count_no_st?: number;
  limit_up_broken_count?: number;
  limit_up_broken_count_no_st?: number;
  limit_up_broken_ratio?: number;
  limit_up_broken_ratio_no_st?: number;
  series?: IndicatorSample[];
  [key: string]: unknown;
};

export type MarketData = {
  time_init1?: number[];
  time_init1_form?: number[];
  changes?: number[];
  datas?: number[];
  b?: number;
  prevClose?: number;
};

export type MonitorData = {
  meta?: {
    date?: string;
    generatedAt?: string;
    source?: string;
  };
  tradeDate?: string;
  updateTime?: string;
  updateTimestamp?: number;
  title?: string;
  market?: MarketData;
  events?: Record<string, EventCategory>;
  stockInfo?: StockPools;
  indicators?: Indicators;
};
