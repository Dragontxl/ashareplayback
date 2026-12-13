/**
 * 背景音乐清单。
 *
 * 音频文件放在 public/bgm/ 下，渲染时通过 staticFile() 引用，
 * 保证 GitHub Actions 中打包后不需要任何网络请求。
 * 管理员后台（admin/）里维护了同一份清单，新增音乐时需要两边同步。
 */

export type BgmTrack = {
  /** 文件名（public/bgm 下） */
  file: string;
  title: string;
  artist: string;
  mood: string;
};

export const BGM_TRACKS: BgmTrack[] = [
  {
    file: 'StarSky-TwoStepsFromHell.mp3',
    title: 'Star Sky',
    artist: 'Two Steps From Hell',
    mood: '史诗 · 默认',
  },
  {
    file: 'Victory-TwoStepsFromHell.mp3',
    title: 'Victory',
    artist: 'Two Steps From Hell',
    mood: '燃向',
  },
  {
    file: 'RiverFlowsInYou-Yiruma.mp3',
    title: 'River Flows in You',
    artist: 'Yiruma',
    mood: '舒缓',
  },
  {
    file: 'TheTruthThatYouLeave-Pianoboy.mp3',
    title: 'The Truth That You Leave',
    artist: 'Pianoboy',
    mood: '钢琴',
  },
];

export const DEFAULT_BGM = 'StarSky-TwoStepsFromHell.mp3';

export const isKnownBgm = (file: string) => BGM_TRACKS.some((track) => track.file === file);
