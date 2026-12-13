import React from 'react';
import type {EventMode} from '../config';
import {COLORS, FONT_STACK, MONO_STACK} from '../theme';
import {HEADER_BOX, MODE_LABEL} from '../replay/layout';
import {formatDate} from '../replay/model';
import type {MonitorData} from '../types';

type Props = {
  data: MonitorData;
  clock: string;
  mode: EventMode;
  closed: boolean;
  pulse: number;
  markedCount: number;
};

const StatusPill: React.FC<{closed: boolean; pulse: number}> = ({closed, pulse}) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      padding: '7px 13px',
      borderRadius: 999,
      background: closed ? '#ecfdf5' : '#fff1f2',
      border: `1px solid ${closed ? '#a7f3d0' : '#fecdd3'}`,
      color: closed ? '#047857' : '#be123c',
      fontSize: 15,
      fontWeight: 600,
      letterSpacing: 0.2,
    }}
  >
    <span
      style={{
        width: 8,
        height: 8,
        borderRadius: 999,
        background: closed ? '#10b981' : '#f43f5e',
        opacity: closed ? 1 : 0.55 + 0.45 * pulse,
        boxShadow: `0 0 0 ${closed ? 0 : 3 + pulse * 3}px ${closed ? 'transparent' : 'rgba(244,63,94,0.16)'}`,
      }}
    />
    {closed ? '已收盘' : '回放中'}
  </div>
);

const ModePill: React.FC<{mode: EventMode}> = ({mode}) => {
  const full = mode === 'full';
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '7px 14px',
        borderRadius: 999,
        background: full ? '#eef4ff' : '#f5f0ff',
        border: `1px solid ${full ? '#bfdbfe' : '#ddd6fe'}`,
        color: full ? '#1d4ed8' : '#6d28d9',
        fontSize: 15,
        fontWeight: 600,
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: 2,
          background: full ? '#3b82f6' : '#8b5cf6',
        }}
      />
      {MODE_LABEL[mode]}
    </div>
  );
};

const Logo = () => (
  <div
    style={{
      width: 54,
      height: 54,
      borderRadius: 15,
      background: 'linear-gradient(140deg, #ef4444 0%, #dc2626 55%, #b91c1c 100%)',
      boxShadow: '0 7px 18px rgba(220,38,38,0.26)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      flex: '0 0 auto',
    }}
  >
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
      <path
        d="M5 23.5L11 16.5L15.5 20.5L27 7.5"
        stroke="white"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M21.5 7.5H27V13"
        stroke="white"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="5" y="26" width="22" height="1.8" rx="0.9" fill="rgba(255,255,255,0.55)" />
    </svg>
  </div>
);

const MarkPill: React.FC<{count: number}> = ({count}) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: 7,
      padding: '7px 13px',
      borderRadius: 999,
      background: '#fffbeb',
      border: '1px solid #fde68a',
      color: '#b45309',
      fontSize: 15,
      fontWeight: 600,
    }}
  >
    <span style={{fontSize: 13, lineHeight: '13px'}}>★</span>
    标识 {count} 只
  </div>
);

export const Header: React.FC<Props> = ({data, clock, mode, closed, pulse, markedCount}) => {
  return (
    <div
      style={{
        position: 'absolute',
        left: HEADER_BOX.left,
        top: HEADER_BOX.top,
        width: HEADER_BOX.width,
        height: HEADER_BOX.height,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <div style={{display: 'flex', alignItems: 'center', gap: 18}}>
        <Logo />
        <div>
          <div style={{display: 'flex', alignItems: 'center', gap: 12}}>
            <span
              style={{
                fontSize: 36,
                lineHeight: '44px',
                fontWeight: 800,
                letterSpacing: 0.5,
                color: COLORS.ink,
                fontFamily: FONT_STACK,
              }}
            >
              盯盘时间轴
            </span>
            <span
              style={{
                fontSize: 18,
                fontWeight: 600,
                color: '#1d4ed8',
                background: '#eef4ff',
                border: '1px solid #dbeafe',
                borderRadius: 9,
                padding: '4px 11px',
                fontFamily: MONO_STACK,
                letterSpacing: 0.3,
              }}
            >
              {formatDate(data.tradeDate) || '---- -- --'}
            </span>
          </div>
          <div
            style={{
              marginTop: 7,
              fontSize: 16,
              color: COLORS.muted,
              letterSpacing: 0.3,
              fontFamily: FONT_STACK,
            }}
          >
            全天回放 · 09:20 – 15:00 · 上证指数分时 / 盘中事件时间轴
          </div>
        </div>
      </div>

      <div style={{display: 'flex', alignItems: 'center', gap: 34}}>
        <div style={{display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 9}}>
          <div style={{display: 'flex', alignItems: 'center', gap: 9}}>
            <StatusPill closed={closed} pulse={pulse} />
            <ModePill mode={mode} />
            {markedCount > 0 ? <MarkPill count={markedCount} /> : null}
          </div>
          <span style={{fontSize: 14, color: COLORS.muted, fontFamily: FONT_STACK}}>
            数据更新 {data.updateTime || '--:--:--'}
          </span>
        </div>

        <div style={{textAlign: 'right'}}>
          <div
            style={{
              fontSize: 14,
              color: COLORS.muted,
              letterSpacing: 2,
              marginBottom: 2,
              fontFamily: FONT_STACK,
            }}
          >
            回放时间
          </div>
          <div
            style={{
              fontSize: 58,
              lineHeight: '62px',
              fontWeight: 700,
              color: COLORS.ink,
              fontFamily: MONO_STACK,
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: 0.5,
            }}
          >
            {clock}
          </div>
        </div>
      </div>
    </div>
  );
};
