export const COLORS = {
  pageBg: '#eef2f7',
  card: '#ffffff',
  ink: '#1f2328',
  inkSoft: '#4b5563',
  muted: '#8b95a5',
  faint: '#c4cbd6',
  grid: '#edf0f4',
  axis: '#c9d0da',
  zero: '#8d97a6',
  market: '#007bff',
  board: '#1f77b4',
  up: '#e63946',
  down: '#2a9d8f',
  broken: '#ff9f1c',
  rebound: '#7c4dff',
  cursor: '#e63946',
  progress: '#2563eb',
  progressSoft: '#dbeafe',
  chipBg: '#f3f6fb',
  future: 'rgba(248, 249, 250, 0.74)',
  mark: '#b45309',
  markBg: 'rgba(251, 191, 36, 0.18)',
  markRing: '#e0a419',
};

export const EVENT_COLORS: Record<string, string> = {
  板块异动: COLORS.board,
  个股涨停: COLORS.up,
  个股跌停: COLORS.down,
  炸板个股: COLORS.broken,
  翘板个股: COLORS.rebound,
};

export const EVENT_ORDER = ['板块异动', '个股涨停', '炸板个股', '个股跌停', '翘板个股'];

export const MARK_COLOR = '#b45309';

export const eventColor = (category: string) => EVENT_COLORS[category] || '#999999';

export const FONT_STACK =
  '"Noto Sans SC", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "WenQuanYi Zen Hei", sans-serif';

export const MONO_STACK =
  '"JetBrains Mono", "Cascadia Mono", Consolas, "SFMono-Regular", "Liberation Mono", monospace';
