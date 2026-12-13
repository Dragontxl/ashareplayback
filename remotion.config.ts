import {Config} from '@remotion/cli/config';

// 纯 SVG/HTML 渲染，不需要 WebGL；在无 GPU 的 GitHub Actions 上更稳。
Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
Config.setConcurrency(2);
