import React from 'react';
import {COLORS, FONT_STACK} from '../theme';
import {INDICATORS_BOX} from '../replay/layout';
import type {DisplayIndicators} from '../replay/model';

type Props = {indicators: DisplayIndicators};

type Item = {label: string; value: string; color: string; dot: string};

export const IndicatorBar: React.FC<Props> = ({indicators}) => {
  const items: Item[] = [
    {label: '成交额', value: indicators.turnover, color: COLORS.ink, dot: '#94a3b8'},
    {label: '较昨日', value: indicators.turnoverChange, color: COLORS.ink, dot: '#94a3b8'},
    {label: '上涨', value: indicators.riseCount, color: COLORS.up, dot: COLORS.up},
    {label: '下跌', value: indicators.fallCount, color: COLORS.down, dot: COLORS.down},
    {label: '涨停', value: indicators.limitUpDisplay, color: COLORS.up, dot: COLORS.up},
    {label: '跌停', value: indicators.limitDownDisplay, color: COLORS.down, dot: COLORS.down},
    {label: '炸板', value: indicators.brokenCountDisplay, color: COLORS.broken, dot: COLORS.broken},
    {label: '炸板率', value: indicators.brokenRatioDisplay, color: COLORS.broken, dot: COLORS.broken},
  ];

  return (
    <div
      style={{
        position: 'absolute',
        left: INDICATORS_BOX.left,
        top: INDICATORS_BOX.top,
        width: INDICATORS_BOX.width,
        height: INDICATORS_BOX.height,
        background: COLORS.card,
        border: '1px solid #e6eaf1',
        borderRadius: 14,
        boxShadow: '0 10px 26px rgba(30,41,59,0.055)',
        display: 'flex',
        alignItems: 'center',
        padding: '0 26px',
        boxSizing: 'border-box',
        fontFamily: FONT_STACK,
      }}
    >
      {items.map((item, index) => (
        <div
          key={item.label}
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: 10,
            flex: 1,
            justifyContent: index === 0 ? 'flex-start' : 'center',
            borderLeft: index === 0 ? 'none' : '1px solid #eef1f5',
            paddingLeft: index === 0 ? 0 : 18,
            height: 32,
          }}
        >
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: 999,
              background: item.dot,
              transform: 'translateY(-2px)',
              flex: '0 0 auto',
            }}
          />
          <span style={{fontSize: 15, color: COLORS.muted, whiteSpace: 'nowrap'}}>{item.label}</span>
          <span
            style={{
              fontSize: 23,
              lineHeight: '26px',
              fontWeight: 700,
              color: item.color,
              whiteSpace: 'nowrap',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {item.value}
          </span>
        </div>
      ))}
    </div>
  );
};
