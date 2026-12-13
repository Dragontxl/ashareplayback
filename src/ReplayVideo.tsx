import React, {useMemo} from 'react';
import {
  AbsoluteFill,
  Audio,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {resolveProps, type ReplayProps} from './config';
import {monitorData} from './data';
import {COLORS, FONT_STACK} from './theme';
import {Chart} from './components/Chart';
import {Header} from './components/Header';
import {IndicatorBar} from './components/IndicatorBar';
import {ProgressBar} from './components/ProgressBar';
import {DESIGN_HEIGHT, DESIGN_WIDTH, FOOTER_Y, PLOT_BOX} from './replay/layout';
import {
  LUNCH_GAP,
  LUNCH_START,
  formatClock,
  getEffectiveEvents,
  getEventBaseTime,
  getIndicatorsAt,
  getReplayRange,
  layoutEvents,
  makeGeometry,
  placeCustomEvents,
} from './replay/model';

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const ReplayVideo: React.FC<ReplayProps> = (inputProps) => {
  const props = resolveProps(inputProps);
  const frame = useCurrentFrame();
  const {fps, durationInFrames, width, height} = useVideoConfig();

  const data = monitorData;
  const mode = props.eventMode;

  const baseTime = useMemo(() => getEventBaseTime(data), [data]);
  const range = useMemo(() => getReplayRange(data, mode), [data, mode]);
  const geometry = useMemo(() => makeGeometry(PLOT_BOX, range, data), [data, range]);
  const effectiveEvents = useMemo(() => getEffectiveEvents(data, mode), [data, mode]);

  const layout = useMemo(
    () => layoutEvents(effectiveEvents, range, geometry, baseTime),
    [baseTime, effectiveEvents, geometry, range],
  );

  const placedCustomEvents = useMemo(
    () => placeCustomEvents(props.customEvents, range),
    [props.customEvents, range],
  );

  const eventCount = useMemo(
    () =>
      Object.values(effectiveEvents).reduce(
        (total, cat) => total + (cat?.time?.length || 0),
        0,
      ),
    [effectiveEvents],
  );

  const markMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const mark of props.marks) map[mark.name] = mark.reason;
    return map;
  }, [props.marks]);

  const introFrames = Math.round(props.introSeconds * fps);
  const outroFrames = Math.round(props.outroSeconds * fps);
  const playFrames = Math.max(1, durationInFrames - introFrames - outroFrames);
  const progress = clamp((frame - introFrames) / playFrames, 0, 1);
  const cutoff = range.start + (range.end - range.start) * progress;

  const clock = formatClock(cutoff >= LUNCH_START ? cutoff + LUNCH_GAP : cutoff);
  const closed = progress >= 1 - 1e-6;

  const indicators = useMemo(
    () => getIndicatorsAt(data, mode, cutoff, range, props.excludeST),
    [cutoff, data, mode, props.excludeST, range],
  );

  const pulse = 0.5 + 0.5 * Math.sin(frame / 9);
  const scale = Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT);
  const offsetX = (width - DESIGN_WIDTH * scale) / 2;
  const offsetY = (height - DESIGN_HEIGHT * scale) / 2;

  const fadeIn = Math.max(1, Math.round(fps * 1.2));
  const fadeOut = Math.max(2, Math.round(fps * 2));
  const audioVolume = (f: number) =>
    interpolate(
      f,
      [0, fadeIn, Math.max(fadeIn + 1, durationInFrames - fadeOut), durationInFrames],
      [0, 0.62, 0.62, 0],
      {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'},
    );

  return (
    <AbsoluteFill style={{background: COLORS.pageBg, overflow: 'hidden'}}>
      {props.bgm ? <Audio src={staticFile(`bgm/${props.bgm}`)} volume={audioVolume} /> : null}
      <div
        style={{
          position: 'absolute',
          left: offsetX,
          top: offsetY,
          width: DESIGN_WIDTH,
          height: DESIGN_HEIGHT,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      >
        <Header
          data={data}
          clock={clock}
          mode={mode}
          closed={closed}
          pulse={pulse}
          markedCount={props.marks.length}
        />
        <IndicatorBar indicators={indicators} />
        <Chart
          data={data}
          mode={mode}
          cutoff={cutoff}
          range={range}
          geometry={geometry}
          layout={layout}
          frame={frame}
          introFrames={introFrames}
          playFrames={playFrames}
          marks={markMap}
          customEvents={placedCustomEvents}
          fps={fps}
        />
        <ProgressBar
          range={range}
          cutoff={cutoff}
          points={layout.points}
          eventCount={eventCount}
        />

        <div
          style={{
            position: 'absolute',
            left: 56,
            top: FOOTER_Y,
            width: 1808,
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: 12.5,
            color: COLORS.muted,
            letterSpacing: 0.3,
            fontFamily: FONT_STACK,
          }}
        >
          <span>
            {mode === 'full' ? '完整切换：展开每次封板 / 炸板 / 翘板' : '仅最终状态：只保留收盘结果'}
            {props.excludeST ? ' · 指标不含 ST' : ' · 指标含 ST'}
            {props.marks.length > 0 ? ` · 标识 ${props.marks.length} 只` : ''}
          </span>
          <span>数据来源 ashare.ldragon.xyz · Remotion 复刻</span>
        </div>
      </div>
    </AbsoluteFill>
  );
};
