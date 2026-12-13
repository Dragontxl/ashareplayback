import raw from '../data/day.json';
import type {MonitorData} from './types';

/**
 * 构建时静态导入，保证 Remotion 在 GitHub Actions 中渲染时没有网络依赖。
 * 数据由 `npm run fetch -- --date ...` 写入 data/day.json 后再打包。
 */
export const monitorData = raw as unknown as MonitorData;
