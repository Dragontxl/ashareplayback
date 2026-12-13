import React from 'react';
import {COLORS, FONT_STACK, MONO_STACK, eventColor} from '../theme';
import {PROGRESS_BOX} from '../replay/layout';
import {
  LUNCH_GAP,
  LUNCH_START,
  formatClock,
  type LaidOutEvent,
} from '../replay/model';

type Props = {
  range: {start: number; end: number};
  cutoff: number;
  points: LaidOutEvent[];
  eventCount: number;
};

const clockOf = (folded: number) =>
  formatClock(folded >= LUNCH_START ? folded + LUNCH_GAP : folded);

export const ProgressBar: React.FC<Props> = ({range, cutoff, points, eventCount}) => {
  const innerWidth = PROGRESS_BOX.width - 64;
  const span = Math.max(1, range.end - range.start);
  const ratio = Math.min(1, Math.max(0, (cutoff - range.start) / span));
  const headX = ratio * innerWidth;
  const lunchRatio = Math.min(1, Math.max(0, (LUNCH_START - range.start) / span));
  const lunchX = lunchRatio * innerWidth;

  const chipWidth = 138;
  const chipX = Math.min(
    Math.max(0, headX - chipWidth / 2),
    innerWidth - chipWidth,
  );

  return (
    <div
      style={{
        position: 'absolute',
        left: PROGRESS_BOX.left,
        top: PROGRESS_BOX.top,
        width: PROGRESS_BOX.width,
        height: PROGRESS_BOX.height,
        background: COLORS.card,
        border: '1px solid #e6eaf1',
        borderRadius: 14,
        boxShadow: '0 10px 26px rgba(30,41,59,0.055)',
        boxSizing: 'border-box',
        padding: '0 32px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        fontFamily: FONT_STACK,
      }}
    >
      <div style={{position: 'relative', width: innerWidth, height: 22}}>
        {/* 轨道 */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 10,
            width: innerWidth,
            height: 6,
            borderRadius: 999,
            background: '#eef2f7',
          }}
        />
        {/* 已完成进度 */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 10,
            width: headX,
            height: 6,
            borderRadius: 999,
            background: COLORS.progress,
          }}
        />

        {/* 事件标记 */}
        {points.map((point, index) => {
          const markerRatio = Math.min(
            1,
            Math.max(0, (point.plotTime - range.start) / span),
          );
          return (
            <span
              key={`pm-${index}`}
              style={{
                position: 'absolute',
                left: markerRatio * innerWidth - 2,
                top: 11,
                width: 4,
                height: 4,
                borderRadius: 999,
                background: eventColor(point.category),
                opacity: markerRatio <= ratio + 0.001 ? 1 : 0.32,
              }}
            />
          );
        })}

        {/* 午休分界 */}
        <div
          style={{
            position: 'absolute',
            left: lunchX,
            top: -2,
            width: 1,
            height: 22,
            background: '#d3dbe6',
          }}
        />

        {/* 当前时间气泡 */}
        <div
          style={{
            position: 'absolute',
            left: chipX,
            top: -18,
            width: chipWidth,
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <span
            style={{
              padding: '3px 10px',
              borderRadius: 7,
              background: COLORS.progress,
              color: '#ffffff',
              fontSize: 14,
              fontWeight: 700,
              fontFamily: MONO_STACK,
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: 0.3,
              boxShadow: '0 4px 10px rgba(37,99,235,0.22)',
            }}
          >
            {clockOf(cutoff)}
          </span>
        </div>

        {/* 进度游标 */}
        {ratio > 0 ? (
          <div
            style={{
              position: 'absolute',
              left: headX - 6,
              top: 7,
              width: 12,
              height: 12,
              borderRadius: 999,
              background: '#ffffff',
              border: `3px solid ${COLORS.progress}`,
              boxSizing: 'border-box',
            }}
          />
        ) : null}
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          marginTop: 8,
          fontSize: 13,
          color: COLORS.muted,
          fontFamily: MONO_STACK,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <span>{clockOf(range.start)}</span>
        <span style={{fontFamily: FONT_STACK, letterSpacing: 0.4}}>
          午休折叠 · 事件 {eventCount}
        </span>
        <span>{clockOf(range.end)}</span>
      </div>
    </div>
  );
};
