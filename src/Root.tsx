import {Composition} from 'remotion';
import {calculateMetadata, defaultProps} from './config';
import {ReplayVideo} from './ReplayVideo';

export const RemotionRoot = () => {
  return (
    <Composition
      id="DayReplay"
      component={ReplayVideo}
      durationInFrames={Math.round(defaultProps.durationInSeconds * defaultProps.fps)}
      fps={defaultProps.fps}
      width={defaultProps.width}
      height={defaultProps.height}
      defaultProps={defaultProps}
      calculateMetadata={calculateMetadata}
    />
  );
};
