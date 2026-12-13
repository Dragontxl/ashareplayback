# A 股盯盘时间轴 · 全天回放

用 [Remotion](https://www.remotion.dev/) 复刻「盯盘时间轴」页面，把某个交易日的 **上证指数分时 + 盘中事件 + 涨停/炸板/跌停状态切换** 渲染成视频。默认渲染 **完整切换**，也可以切换为 **仅最终状态**。

![预览](docs/preview.png)

## 特性

- **全天回放**：09:20 – 15:00，午休（11:30 – 13:00）折叠，时间轴与画面均为确定性计算。
- **两种事件模式**
  - `full` 完整切换（默认）：展开股票池 `limit_timeline`，封板 / 炸板 / 跌停 / 翘板每次切换都会出现。
  - `final` 仅最终状态：只使用事件池，并补充最后一次翘板时间。
- **真实数据**：从公开归档 `https://ashare.ldragon.xyz/archive/YYYY-MM-DD.json` 抓取，默认从当天向前探测最近 21 天。
- **GitHub Actions 友好**：固定北京时间、安装中文字体、自动抓数、渲染并上传 mp4 + 预览 PNG。
- **任意分辨率**：设计稿 1920×1080，按输出分辨率整体缩放，支持 720p / 1080p / 1440p / 4K。

## 快速开始

```bash
npm ci

# 抓最近一个交易日的归档（也可以 --date 2026-12-11 / --file ./archive.json）
npm run fetch -- --date auto --out data/day.json

# 生成 Remotion props（默认 full / 180s / 30fps / 1080p）
npm run props -- --mode full --duration 180 --fps 30 --resolution 1080p

# 本地预览
npx remotion studio src/index.ts

# 渲染视频
npx remotion render src/index.ts DayReplay out/day-replay.mp4 --props=out/props.json

# 渲染某帧 PNG
npx remotion still src/index.ts DayReplay out/preview.png --frame=3348 --props=out/props.json
```

> `data/day.json` 由抓取脚本生成，已在 `.gitignore` 中忽略；本地首次运行前必须先抓数据。

### 命令行参数

`scripts/fetch-data.mjs`

| 参数 | 说明 |
| --- | --- |
| `--date auto` / `--date YYYY-MM-DD` | 自动探测最近归档，或指定交易日 |
| `--file <path>` | 直接读取本地归档 / 已归一化 JSON |
| `--url <url>` | 从指定 URL 读取归档 |
| `--out <path>` | 输出路径，默认 `data/day.json` |
| `--archive-base <url>` | 归档 CDN 地址 |
| `--status-base <url>` | 归档日期接口地址（可选，需要 `ASHARE_DATA_TOKEN`） |

`scripts/build-props.mjs`

| 参数 | 说明 |
| --- | --- |
| `--mode full\|final` | 完整切换 / 仅最终状态 |
| `--duration <秒>` | 视频总时长，默认 180 |
| `--fps <1-60>` | 帧率，默认 30 |
| `--resolution 720p\|1080p\|1440p\|4k` | 分辨率预设 |
| `--width` / `--height` | 自定义分辨率（优先于预设） |
| `--intro` / `--outro` | 片头 / 片尾停留秒数 |
| `--exclude-st true\|false` | 指标是否排除 ST |
| `--out <path>` | props 输出路径，同时生成 `*.meta.json` |

也可以直接用环境变量：`REPLAY_MODE`、`REPLAY_DURATION`、`REPLAY_FPS`、`REPLAY_RESOLUTION`、`REPLAY_WIDTH`、`REPLAY_HEIGHT`、`REPLAY_INTRO`、`REPLAY_OUTRO`、`REPLAY_EXCLUDE_ST`。

## GitHub Actions

工作流：`.github/workflows/day-replay.yml`

- **手动触发**：选择日期、模式（`full` / `final` / `both`）、时长、帧率、分辨率、是否排除 ST。
- **定时触发**：工作日 `09:00 UTC`（北京时间 17:00）自动渲染，节假日会回退到最近一个可用归档。
- 产物：`out/*.mp4`、`out/preview-*.png`、`data/day.json`，保留 14 天。

CI 中做了这些适配：

- 用 `Intl` / 显式 `UTC+8` 计算北京时间零点，避免 runner 处于 UTC 时把日界线算错；
- 安装 `fonts-noto-cjk`，确保中文正常渲染；
- 使用 `remotion browser ensure` 预下载 headless shell；
- 渲染并发固定为 2，适配无 GPU 的 Linux runner。

## 管理员后台

`admin/` 是一个部署在 Cloudflare Workers 上的后台，用来触发渲染、维护标识股票和背景音乐：

- **手动触发 workflow**：选择交易日、事件模式（完整切换 / 仅最终状态 / 两种都渲染）、时长、帧率、分辨率、背景音乐、标识股票与盘中事件，直接调用 GitHub Actions 的 `workflow_dispatch`。
- **标识股票**：填写股票名 + 标识原因（≤24 字），保存到仓库的 `config/marks.json`。渲染时标识股票会强制显示，原因竖排在股票名的同侧方向（名字在横轴上方，原因就在名字上方；否则在下方）。
- **盘中事件**：填写盘面时间（如 `10:25:30`）、显示时长（播放秒数，1–60）和事件文案（≤40 字），保存到 `config/events.json`。视频播到对应盘面时间时会显示提示卡与竖向标记线，最多同时展示 3 条。
- **背景音乐**：默认 `StarSky-TwoStepsFromHell.mp3`，可选 `public/bgm` 下的其它曲目或静音。
- **成片查看**：每次渲染会把 mp4 / 预览图发布成 GitHub Release，后台直接内嵌播放并给出下载链接。
- **成片归档（R2）**：渲染完成后同步上传到 R2 bucket（`ashare`）的 `replay/<日期>/<模式>/<分辨率>/`，可通过 `https://ashare.ldragon.xyz/<路径>` 直接访问；R2 只保留最近 3 天的产物，更早对象自动删除。
- **运行记录**：展示最近 12 次运行的排队 / 运行中 / 成功 / 失败状态。

### 部署

```bash
# 本地开发（需要 admin/.dev.vars 里的 ADMIN_TOKEN / GH_PAT）
npm run admin:dev

# 部署（需要 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID）
npm run admin:deploy
```

Wrangler 配置在 `admin/wrangler.jsonc`，后台页面在 `admin/public/`，API 在 `admin/src/index.js`。

Worker 需要两个密钥：

| 名称 | 说明 |
| --- | --- |
| `ADMIN_TOKEN` | 后台登录口令，前端只在 `localStorage` 里保存 |
| `GH_PAT` | GitHub Token，需要 `actions:write`（触发 workflow）和 `contents:write`（保存 `config/marks.json`） |

`main` 分支上 `admin/**` 的改动会通过 `.github/workflows/deploy-admin.yml` 自动部署；仓库 Secrets 需要配置 `CF_API_TOKEN`、`CF_ACCOUNT_ID`、`GH_PAT`、`ADMIN_TOKEN`。成片归档到 R2 还需要 `R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_BUCKET_NAME`（由 `.github/workflows/day-replay.yml` 的「Upload release assets to R2 and prune (3 days)」步骤使用）。

> 所有令牌都只通过 `wrangler secret` / GitHub Secrets 注入，不会写进仓库文件。

### 配置数据

| 文件 | 说明 |
| --- | --- |
| `config/marks.json` | 标识股票 `[{name, reason}]`，后台「保存到仓库」时写入 |
| `config/events.json` | 盘中事件 `[{time, duration, text}]`，`time` 为盘面时间，`duration` 为播放秒数 |
| `public/bgm/*.mp3` | 可选背景音乐，默认 `StarSky-TwoStepsFromHell.mp3` |

手动运行工作流时也可以通过 `marks` / `events` 输入临时覆盖，不会改动仓库里的配置。

## 还原说明

- **回放范围**：09:20（33600s）到 15:00（48600s），午休 11:30（41400s）– 13:00（46800s）折叠 5400s。
- **事件状态**：`1` 封板、`2` 炸板、`3` 跌停、`4` 翘板。
- **09:25 集合竞价**：事件在 09:25:00 – 09:25:50 水平摊开，同一屏幕位置按 35px 垂直堆叠，并显示汇总标签；名称过密时会被碰撞剔除。
- **事件标签**：竖排股票名会做碰撞剔除，时间标签按最小间距过滤；圆点和颜色始终保留。
- **图表 Y 轴**：以 0% 对称，按当日最大涨跌幅上下各留 10% padding。
- **指标**：涨停 / 跌停 / 炸板显示 `不含ST（含ST）`，炸板率显示 `不含ST%（含ST%）`；播放到终点时直接使用收盘指标。
- **指标采样**：部分归档的 `indicators.series` 只有收盘前最后 20 个点，盘中会按原逻辑显示 `--`，属于数据源限制。

## 目录结构

```
.
├─ .github/workflows/day-replay.yml   # CI：抓数 → 渲染 → 上传
├─ scripts/
│  ├─ fetch-data.mjs                  # 归档抓取与归一化
│  └─ build-props.mjs                 # CLI → Remotion props / meta
├─ src/
│  ├─ ReplayVideo.tsx                 # 主合成：时间轴帧映射
│  ├─ Root.tsx / index.ts             # Remotion 注册
│  ├─ config.ts                       # props 类型、默认值、calculateMetadata
│  ├─ data.ts                         # 静态导入 data/day.json
│  ├─ theme.ts / types.ts
│  ├─ replay/
│  │  ├─ model.ts                     # 事件展开、指标、布局、分时线
│  │  └─ layout.ts                    # 1920×1080 设计坐标
│  └─ components/
│     ├─ Header.tsx / IndicatorBar.tsx
│     ├─ Chart.tsx
│     └─ ProgressBar.tsx
└─ data/day.json                      # 抓取生成（git ignore）
```

## 数据说明

归档 JSON 顶层包含 `meta`、`monitor{events,indicators,market}`、`review{stocks,hot_stocks}`。抓取脚本会归一化成与原项目 `GetStockMonitorDataByDate` 对齐的结构：

- `market.sse_trend.candle['000001.SS'].lines` → `market.time_init1 / changes / datas`
- `monitor.events` → `events`
- `monitor.indicators` → `indicators`
- `review.stocks` 按首封 / 最后封板 / 最后炸板 / 跌停天数分类为 `stockInfo.info_zt / info_zb / info_dt`

数据版权归原始数据提供方所有，本项目仅用于个人学习与研究。
