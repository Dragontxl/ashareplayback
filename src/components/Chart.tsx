import React, {useMemo} from 'react';
import type {EventMode} from '../config';
import type {StockMark} from '../config';
import {COLORS, FONT_STACK, MARK_COLOR, MONO_STACK, eventColor} from '../theme';
import {CHART_BOX, PLOT_BOX} from '../replay/layout';
import {
  LUNCH_GAP,
  LUNCH_START,
  calculateOptimalInterval,
  clockSeconds,
  fold,
  formatClock,
  getIndexAtCutoff,
  getMarketDots,
  getVisibleMarketSegments,
  type ChartGeometry,
  type EventLayout,
  type PlacedCustomEvent,
} from '../replay/model';
import type {MonitorData} from '../types';

type Props = {
  data: MonitorData;
  mode: EventMode;
  cutoff: number;
  range: {start: number; end: number};
  geometry: ChartGeometry;
  layout: EventLayout;
  frame: number;
  introFrames: number;
  playFrames: number;
  /** 标识股票：名称 + 盘面时间 + 标识内容，显示在该时间点对应的股票名同侧 */
  marks: StockMark[];
  /** 管理员添加的盘中事件（已映射到时间轴） */
  customEvents: PlacedCustomEvent[];
  fps: number;
};

const axisClock = (folded: number) =>
  formatClock(folded >= LUNCH_START ? folded + LUNCH_GAP : folded);

const LEGEND: {label: string; color: string; line?: boolean}[] = [
  {label: '上证指数', color: COLORS.market, line: true},
  {label: '个股涨停', color: COLORS.up},
  {label: '炸板个股', color: COLORS.broken},
  {label: '个股跌停', color: COLORS.down},
  {label: '翘板个股', color: COLORS.rebound},
  {label: '板块异动', color: COLORS.board},
];

export const Chart: React.FC<Props> = ({
  data,
  mode,
  cutoff,
  range,
  geometry,
  layout,
  frame,
  introFrames,
  playFrames,
  marks,
  customEvents,
  fps,
}) => {
  const markCount = marks.length;
  const indexPoint = getIndexAtCutoff(data, cutoff);
  const segments = getVisibleMarketSegments(data, cutoff, range, geometry);
  const dots = getMarketDots(data, cutoff, range, geometry);

  const yTicks = useMemo(() => {
    const interval = calculateOptimalInterval(geometry.maxY - geometry.minY, 5);
    const ticks: number[] = [];
    const start = Math.ceil(geometry.minY / interval) * interval;
    for (let v = start; v <= geometry.maxY + 1e-9; v += interval) {
      ticks.push(Number(v.toFixed(6)));
    }
    return ticks;
  }, [geometry.maxY, geometry.minY]);

  const xTicks = useMemo(() => {
    const ticks: {x: number; label: string}[] = [];
    const divisions = 8;
    for (let i = 0; i <= divisions; i++) {
      const t = range.start + ((range.end - range.start) * i) / divisions;
      ticks.push({x: geometry.xOf(t), label: axisClock(t)});
    }
    return ticks;
  }, [geometry, range.end, range.start]);

  const cursorX = geometry.xOf(cutoff);
  const cursorLabelWidth = 112;
  const cursorLabelX = Math.min(
    Math.max(geometry.left + 4, cursorX - cursorLabelWidth / 2),
    geometry.left + geometry.width - cursorLabelWidth - 4,
  );

  // 全天视图下事件非常密集：给竖排股票名做碰撞剔除，点始终保留。
  // 标识股票优先级最高：必显示，并在股票名同侧（上方/下方）追加标识原因。
  const namePlacements = useMemo(() => {
    type Box = {x1: number; y1: number; x2: number; y2: number};
    type Placement = {nameTop: number; reasonTop: number | null; reasonChars: string[]};

    const boxes: Box[] = [];
    const placements = new Map<number, Placement>();
    const chartTop = geometry.top + 4;
    const chartBottom = geometry.top + geometry.height - 4;
    const charHeight = 19;
    const reasonCharHeight = 14.5;
    const halfWidth = 11;
    const gap = 31;
    const reasonGap = 7;
    const maxReasonChars = 24;

    // 标识股票按「名称 + 盘面时间」定位：取该股票在该时间点附近的事件点，
    // 在股票名同侧显示标识内容；找不到对应点（超出容差）则不显示。
    const MAX_TIME_DELTA = 180; // ±3 分钟
    const reasonByPoint = new Map<number, string>();
    for (const mark of marks) {
      const target = fold(clockSeconds(mark.time));
      let bestIndex = -1;
      let bestDelta = Infinity;
      layout.points.forEach((point, index) => {
        if (point.name !== mark.name) return;
        const d = Math.abs(point.plotTime - target);
        if (d < bestDelta) {
          bestDelta = d;
          bestIndex = index;
        }
      });
      if (bestIndex >= 0 && bestDelta <= MAX_TIME_DELTA) {
        reasonByPoint.set(bestIndex, mark.reason);
      }
    }

    const items = layout.points
      .map((point, index) => ({
        point,
        index,
        reason: (reasonByPoint.get(index) || '').slice(0, maxReasonChars),
      }))
      .filter((item) => item.point.plotTime <= cutoff + 0.001)
      .sort((a, b) => a.point.plotTime - b.point.plotTime || a.index - b.index);

    const hits = (box: Box) =>
      boxes.some(
        (b) =>
          box.x1 < b.x2 + 2 &&
          box.x2 > b.x1 - 2 &&
          box.y1 < b.y2 + 2 &&
          box.y2 > b.y1 - 2,
      );

    const commit = (
      item: (typeof items)[number],
      side: 'up' | 'down',
      top: number,
      reasonChars: string[],
    ) => {
      const nameHeight = Array.from(item.point.name).length * charHeight;
      const reasonHeight = reasonChars.length * reasonCharHeight;
      const reasonOnTop = side === 'up';
      placements.set(item.index, {
        nameTop: reasonOnTop
          ? top + reasonHeight + (reasonChars.length ? reasonGap : 0)
          : top,
        reasonTop: reasonChars.length
          ? reasonOnTop
            ? top
            : top + nameHeight + reasonGap
          : null,
        reasonChars,
      });
      boxes.push({
        x1: item.point.x - halfWidth,
        y1: top,
        x2: item.point.x + halfWidth,
        y2: top + nameHeight + (reasonChars.length ? reasonGap + reasonHeight : 0),
      });
    };

    const tryPlace = (item: (typeof items)[number], force: boolean) => {
      const nameChars = Array.from(item.point.name);
      if (nameChars.length === 0) return false;
      const nameHeight = nameChars.length * charHeight;
      let reasonChars = Array.from(item.reason);
      const sides: Array<'up' | 'down'> = item.point.side === 'up' ? ['up', 'down'] : ['down', 'up'];

      for (const side of sides) {
        const reasonHeight = reasonChars.length * reasonCharHeight;
        const total = nameHeight + (reasonChars.length ? reasonGap + reasonHeight : 0);
        const top = side === 'up' ? item.point.y - gap - total : item.point.y + gap;
        if (top < chartTop || top + total > chartBottom) continue;
        const box: Box = {
          x1: item.point.x - halfWidth,
          y1: top,
          x2: item.point.x + halfWidth,
          y2: top + total,
        };
        if (!force && hits(box)) continue;
        commit(item, side, top, reasonChars);
        return true;
      }

      if (!force) return false;

      // 标识股票兜底：缩到放得下为止，并夹在绘图区内，保证一定出现在画面中。
      const available = chartBottom - chartTop;
      while (
        reasonChars.length > 0 &&
        nameHeight + reasonGap + reasonChars.length * reasonCharHeight > available
      ) {
        reasonChars = reasonChars.slice(0, -1);
      }
      const reasonHeight = reasonChars.length * reasonCharHeight;
      const total = nameHeight + (reasonChars.length ? reasonGap + reasonHeight : 0);
      const side = item.point.side;
      const rawTop = side === 'up' ? item.point.y - gap - total : item.point.y + gap;
      const top = Math.min(Math.max(chartTop, rawTop), chartBottom - total);
      commit(item, side, top, reasonChars);
      return true;
    };

    for (const item of items) if (item.reason) tryPlace(item, true);
    for (const item of items) if (!item.reason) tryPlace(item, false);
    return placements;
  }, [cutoff, geometry.height, geometry.top, layout.points, marks]);

  // 标识股票的标签最后绘制，避免被其他股票名盖住。
  const orderedPoints = useMemo(
    () =>
      layout.points
        .map((point, index) => ({point, index}))
        .sort((a, b) => {
          const am = namePlacements.get(a.index)?.reasonChars.length ? 1 : 0;
          const bm = namePlacements.get(b.index)?.reasonChars.length ? 1 : 0;
          return am - bm || a.index - b.index;
        }),
    [layout.points, namePlacements],
  );

  // 时间标签同样做最小间距过滤，避免每秒钟的标签糊成一排。
  const visibleTimeLabels = useMemo(() => {
    const out: typeof layout.labels = [];
    let lastX = -Infinity;
    const ordered = [...layout.labels].sort((a, b) => a.plotTime - b.plotTime);
    for (const label of ordered) {
      if (label.plotTime > cutoff + 0.001) continue;
      if (label.text.includes('集合竞价')) continue;
      if (label.x - lastX < 64) continue;
      out.push(label);
      lastX = label.x;
    }
    return out;
  }, [cutoff, layout.labels]);

  const specialCount = useMemo(
    () => layout.points.filter((point) => point.special925).length,
    [layout.points],
  );
  const showSpecialSummary = specialCount > 0 && cutoff >= 33890;

  const reveal = (plotTime: number) => {
    if (plotTime > cutoff + 0.001) return -1;
    const span = Math.max(1, range.end - range.start);
    const revealFrame = introFrames + ((plotTime - range.start) / span) * playFrames;
    return Math.max(0, Math.min(1, (frame - revealFrame + 1) / 5));
  };

  // 盘中事件：按盘面时间出现，按「播放秒数」停留
  const activeCustomEvents = useMemo(() => {
    const span = Math.max(1, range.end - range.start);
    return customEvents
      .map((event) => {
        const startFrame = introFrames + ((event.plotTime - range.start) / span) * playFrames;
        return {event, startFrame, endFrame: startFrame + event.durationSeconds * fps};
      })
      .filter(({startFrame, endFrame}) => frame >= startFrame - 0.5 && frame <= endFrame)
      .slice(0, 3);
  }, [customEvents, fps, frame, introFrames, playFrames, range.end, range.start]);

  const changeColor =
    indexPoint == null ? COLORS.muted : indexPoint.change >= 0 ? COLORS.up : COLORS.down;
  const changeText =
    indexPoint == null
      ? '--'
      : `${indexPoint.change >= 0 ? '+' : ''}${indexPoint.change.toFixed(2)}%`;
  const valueText = indexPoint && indexPoint.value > 0 ? indexPoint.value.toFixed(2) : '--';

  const marketPath = (points: {x: number; y: number}[]) =>
    points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');

  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: CHART_BOX.left,
          top: CHART_BOX.top,
          width: CHART_BOX.width,
          height: CHART_BOX.height,
          background: COLORS.card,
          border: '1px solid #e3e9f2',
          borderRadius: 18,
          boxShadow: '0 16px 36px rgba(30,41,59,0.065)',
        }}
      />

      <div
        style={{
          position: 'absolute',
          left: PLOT_BOX.left,
          top: CHART_BOX.top + 18,
          width: PLOT_BOX.width,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontFamily: FONT_STACK,
          zIndex: 2,
        }}
      >
        <div style={{display: 'flex', alignItems: 'center', gap: 22}}>
          {(markCount > 0
            ? [...LEGEND, {label: '标识股票', color: MARK_COLOR}]
            : LEGEND
          ).map((item) => (
            <div key={item.label} style={{display: 'flex', alignItems: 'center', gap: 7}}>
              {item.line ? (
                <span
                  style={{
                    display: 'inline-block',
                    width: 24,
                    height: 3,
                    borderRadius: 2,
                    background: item.color,
                  }}
                />
              ) : (
                <span
                  style={{
                    display: 'inline-block',
                    width: 9,
                    height: 9,
                    borderRadius: 999,
                    background: item.color,
                  }}
                />
              )}
              <span style={{fontSize: 15, color: COLORS.inkSoft}}>{item.label}</span>
            </div>
          ))}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: 10,
            padding: '5px 13px',
            borderRadius: 9,
            background:
              indexPoint == null
                ? '#f8fafc'
                : indexPoint.change >= 0
                  ? 'rgba(230,57,70,0.075)'
                  : 'rgba(42,157,143,0.085)',
            border: `1px solid ${
              indexPoint == null ? '#e5eaf1' : indexPoint.change >= 0 ? '#fbd5d9' : '#c7e9e3'
            }`,
          }}
        >
          <span style={{fontSize: 14, color: COLORS.muted}}>上证指数</span>
          <span
            style={{
              fontSize: 20,
              fontWeight: 700,
              color: COLORS.ink,
              fontFamily: MONO_STACK,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {valueText}
          </span>
          <span
            style={{
              fontSize: 18,
              fontWeight: 700,
              color: changeColor,
              fontFamily: MONO_STACK,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {changeText}
          </span>
        </div>
      </div>

      <svg
        width={1920}
        height={1080}
        style={{position: 'absolute', left: 0, top: 0, pointerEvents: 'none'}}
      >
        <defs>
          <clipPath id="plot-clip">
            <rect
              x={geometry.left}
              y={geometry.top}
              width={geometry.width}
              height={geometry.height}
            />
          </clipPath>
          <linearGradient id="market-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={COLORS.market} stopOpacity={0.17} />
            <stop offset="100%" stopColor={COLORS.market} stopOpacity={0.01} />
          </linearGradient>
        </defs>

        <g clipPath="url(#plot-clip)">
          {/* 网格 */}
          {Array.from({length: 9}, (_, i) => {
            const x = geometry.left + (geometry.width * (i + 1)) / 10;
            return (
              <line
                key={`vg-${i}`}
                x1={x}
                y1={geometry.top}
                x2={x}
                y2={geometry.top + geometry.height}
                stroke={COLORS.grid}
                strokeWidth={1}
              />
            );
          })}
          {yTicks.map((v) => {
            const y = geometry.yOf(v);
            return (
              <line
                key={`hg-${v}`}
                x1={geometry.left}
                y1={y}
                x2={geometry.left + geometry.width}
                y2={y}
                stroke={COLORS.grid}
                strokeWidth={1}
              />
            );
          })}

          {/* 分时线 + 面积 */}
          {segments.map((segment, index) => {
            if (segment.length < 2) return null;
            const first = segment[0];
            const last = segment[segment.length - 1];
            const area = `${marketPath(segment)} L${last.x.toFixed(2)},${geometry.baseY.toFixed(
              2,
            )} L${first.x.toFixed(2)},${geometry.baseY.toFixed(2)} Z`;
            return (
              <g key={`seg-${index}`}>
                <path d={area} fill="url(#market-fill)" />
                <path
                  d={marketPath(segment)}
                  fill="none"
                  stroke={COLORS.market}
                  strokeWidth={3.2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </g>
            );
          })}
          {dots.map((dot, i) => (
            <circle key={`dot-${i}`} cx={dot.x} cy={dot.y} r={3.4} fill={COLORS.market} />
          ))}

          {/* 零轴 */}
          {geometry.baseY >= geometry.top && geometry.baseY <= geometry.top + geometry.height ? (
            <g>
              <line
                x1={geometry.left}
                y1={geometry.baseY}
                x2={geometry.left + geometry.width}
                y2={geometry.baseY}
                stroke={COLORS.zero}
                strokeWidth={1.1}
              />
              <text
                x={geometry.left + 8}
                y={geometry.baseY - 6}
                fill={COLORS.muted}
                fontSize={12.5}
                fontFamily={FONT_STACK}
              >
                0%
              </text>
            </g>
          ) : null}

          {/* 盘中事件标记线 */}
          {activeCustomEvents.map(({event, startFrame, endFrame}) => (
            <g
              key={`ce-${event.time}-${event.text}`}
              opacity={Math.min(
                1,
                Math.max(0, Math.min((frame - startFrame + 1) / 8, (endFrame - frame + 1) / 10)),
              )}
            >
              <line
                x1={geometry.xOf(event.plotTime)}
                y1={geometry.top}
                x2={geometry.xOf(event.plotTime)}
                y2={geometry.top + geometry.height}
                stroke="#f59e0b"
                strokeWidth={2}
                strokeDasharray="6 5"
                opacity={0.7}
              />
              <circle
                cx={geometry.xOf(event.plotTime)}
                cy={geometry.top + 6}
                r={4.5}
                fill="#f59e0b"
                stroke="#ffffff"
                strokeWidth={2}
              />
            </g>
          ))}

          {/* 未来区域淡出 */}
          {cursorX < geometry.left + geometry.width ? (
            <rect
              x={cursorX}
              y={geometry.top}
              width={geometry.left + geometry.width - cursorX}
              height={geometry.height}
              fill={COLORS.future}
            />
          ) : null}

          {/* 事件点与竖排标签 */}
          {orderedPoints.map(({point, index}) => {
            const progress = reveal(point.plotTime);
            if (progress < 0) return null;
            const color = eventColor(point.category);
            const scale = 0.35 + 0.65 * progress;
            const span = Math.max(1, range.end - range.start);
            const revealFrame = introFrames + ((point.plotTime - range.start) / span) * playFrames;
            const age = frame - revealFrame;
            const ring = age >= 0 && age < 18 ? Math.max(0, 1 - age / 18) : 0;
            const placement = namePlacements.get(index);
            const labelTop = placement?.nameTop;
            const reasonChars = placement?.reasonChars || [];
            const reasonTop = placement?.reasonTop ?? null;
            const marked = reasonChars.length > 0;
            const chars = Array.from(point.name);
            const charHeight = 19;

            return (
              <g key={`ev-${index}`} opacity={Math.min(1, progress * 1.4)}>
                {Math.abs(point.y - geometry.baseY) > 8 ? (
                  <line
                    x1={point.x}
                    y1={geometry.baseY}
                    x2={point.x}
                    y2={point.y}
                    stroke="#b7c0cc"
                    strokeWidth={1}
                    strokeDasharray="4 4"
                  />
                ) : null}
                {ring > 0 ? (
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={6 + (1 - ring) * 11}
                    fill="none"
                    stroke={color}
                    strokeWidth={2}
                    opacity={ring * 0.55}
                  />
                ) : null}
                {marked ? (
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={10.5}
                    fill="none"
                    stroke={COLORS.markRing}
                    strokeWidth={1.8}
                  />
                ) : null}
                <circle
                  cx={point.x}
                  cy={point.y}
                  r={6.4 * scale}
                  fill={color}
                  stroke="#ffffff"
                  strokeWidth={2}
                />
                {labelTop == null
                  ? null
                  : chars.map((ch, charIndex) => (
                      <text
                        key={`ch-${charIndex}`}
                        x={point.x}
                        y={labelTop + 15 + charIndex * charHeight}
                        textAnchor="middle"
                        fill={color}
                        stroke="#ffffff"
                        strokeWidth={3}
                        paintOrder="stroke"
                        strokeLinejoin="round"
                        fontSize={14}
                        fontWeight={700}
                        fontFamily={FONT_STACK}
                      >
                        {ch}
                      </text>
                    ))}
                {marked && reasonTop != null
                  ? [
                      <rect
                        key="reason-bg"
                        x={point.x - 9.5}
                        y={reasonTop - 3}
                        width={19}
                        height={reasonChars.length * 14.5 + 6}
                        rx={5}
                        fill={COLORS.markBg}
                        stroke="rgba(224,164,25,0.55)"
                        strokeWidth={0.8}
                      />,
                      ...reasonChars.map((ch, charIndex) => (
                        <text
                          key={`rs-${charIndex}`}
                          x={point.x}
                          y={reasonTop + 11 + charIndex * 14.5}
                          textAnchor="middle"
                          fill={MARK_COLOR}
                          stroke="#ffffff"
                          strokeWidth={2.4}
                          paintOrder="stroke"
                          strokeLinejoin="round"
                          fontSize={11.5}
                          fontWeight={700}
                          fontFamily={FONT_STACK}
                        >
                          {ch}
                        </text>
                      )),
                    ]
                  : null}
              </g>
            );
          })}

          {/* 09:25 集合竞价：几十只股票在同一分钟，点已堆叠，这里只给汇总说明 */}
          {showSpecialSummary ? (
            <text
              x={geometry.left + 12}
              y={geometry.top + 24}
              fill="#5b6472"
              stroke="#ffffff"
              strokeWidth={3}
              paintOrder="stroke"
              strokeLinejoin="round"
              fontSize={13}
              fontFamily={FONT_STACK}
            >
              09:25 集合竞价 · {specialCount} 只
            </text>
          ) : null}
        </g>

        {/* 事件时间标签：放在绘图区底部，并按最小间距过滤 */}
        <g clipPath="url(#plot-clip)">
          {visibleTimeLabels.map((label, index) => {
            const progress = reveal(label.plotTime);
            if (progress < 0) return null;
            return (
              <text
                key={`tl-${index}`}
                x={label.x}
                y={geometry.top + geometry.height - 7}
                textAnchor="middle"
                fill="#667085"
                stroke="#ffffff"
                strokeWidth={3}
                paintOrder="stroke"
                strokeLinejoin="round"
                fontSize={11.5}
                fontFamily={MONO_STACK}
                opacity={Math.min(1, progress * 1.4)}
              >
                {label.text}
              </text>
            );
          })}
        </g>

        {/* 坐标轴刻度 */}
        {yTicks.map((v) => {
          const y = geometry.yOf(v);
          return (
            <text
              key={`yl-${v}`}
              x={geometry.left - 12}
              y={y + 4}
              textAnchor="end"
              fill={COLORS.muted}
              fontSize={13}
              fontFamily={MONO_STACK}
              style={{fontVariantNumeric: 'tabular-nums'}}
            >
              {v.toFixed(2)}%
            </text>
          );
        })}
        {xTicks.map((tick, index) => (
          <g key={`xt-${index}`}>
            <line
              x1={tick.x}
              y1={geometry.top + geometry.height}
              x2={tick.x}
              y2={geometry.top + geometry.height + 5}
              stroke={COLORS.axis}
              strokeWidth={1}
            />
            <text
              x={tick.x}
              y={geometry.top + geometry.height + 25}
              textAnchor="middle"
              fill={COLORS.muted}
              fontSize={13}
              fontFamily={MONO_STACK}
            >
              {tick.label}
            </text>
          </g>
        ))}

        {/* 回放指针 */}
        <line
          x1={cursorX}
          y1={geometry.top}
          x2={cursorX}
          y2={geometry.top + geometry.height + 30}
          stroke={COLORS.cursor}
          strokeWidth={2}
          strokeDasharray="5 5"
        />
        <g>
          <rect
            x={cursorLabelX}
            y={geometry.top + 8}
            width={cursorLabelWidth}
            height={28}
            rx={7}
            fill={COLORS.cursor}
            opacity={0.96}
          />
          <text
            x={cursorLabelX + cursorLabelWidth / 2}
            y={geometry.top + 8 + 19}
            textAnchor="middle"
            fill="#ffffff"
            fontSize={15}
            fontWeight={700}
            fontFamily={MONO_STACK}
            style={{fontVariantNumeric: 'tabular-nums'}}
          >
            {formatClock(cutoff >= LUNCH_START ? cutoff + LUNCH_GAP : cutoff)}
          </text>
        </g>
      </svg>

      {/* 盘中事件提示卡 */}
      {activeCustomEvents.map(({event, startFrame, endFrame}, index) => {
        const opacity = Math.min(
          1,
          Math.max(0, Math.min((frame - startFrame + 1) / 8, (endFrame - frame + 1) / 10)),
        );
        return (
          <div
            key={`ce-card-${event.time}-${event.text}`}
            style={{
              position: 'absolute',
              left: CHART_BOX.left + CHART_BOX.width - 446,
              top: CHART_BOX.top + 62 + index * 86,
              width: 430,
              padding: '10px 14px 11px',
              borderRadius: 12,
              border: '1px solid #fcd34d',
              borderLeft: '4px solid #f59e0b',
              background: 'rgba(255, 251, 235, 0.97)',
              boxShadow: '0 12px 26px rgba(15, 23, 42, 0.12)',
              fontFamily: FONT_STACK,
              opacity,
              zIndex: 6,
            }}
          >
            <div style={{display: 'flex', alignItems: 'center', gap: 8}}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: '#92400e',
                  background: '#fde68a',
                  borderRadius: 5,
                  padding: '1px 7px',
                  letterSpacing: 0.3,
                }}
              >
                盘中事件
              </span>
              <span
                style={{
                  fontSize: 12,
                  color: '#92400e',
                  fontFamily: MONO_STACK,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {event.time}
              </span>
            </div>
            <div
              style={{
                marginTop: 4,
                fontSize: 15,
                fontWeight: 700,
                color: COLORS.ink,
                lineHeight: 1.45,
              }}
            >
              {event.text}
            </div>
          </div>
        );
      })}
    </>
  );
};
