/* 盯盘时间轴 · 管理员后台前端（无构建步骤） */

const $ = (id) => document.getElementById(id);

const TOKEN_KEY = 'ashare_admin_token';

const state = {
  token: localStorage.getItem(TOKEN_KEY) || '',
  config: null,
  marks: [],
  events: [],
  mode: 'full',
  runs: [],
  release: null,
  pollTimer: 0,
  stocksTimer: 0,
  stockTimes: {},
};

/* ---------------- 基础工具 ---------------- */

async function api(path, {method = 'GET', body} = {}) {
  const res = await fetch(path, {
    method,
    headers: {
      ...(body ? {'content-type': 'application/json'} : {}),
      ...(state.token ? {authorization: `Bearer ${state.token}`} : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) {
    if (res.status === 401) logout(false);
    throw new Error(data.error || `请求失败（HTTP ${res.status}）`);
  }
  return data;
}

let toastTimer = 0;
function toast(message, type = 'ok') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast${type === 'error' ? ' error' : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3600);
}

const pad = (n) => String(n).padStart(2, '0');

function beijingToday() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const bj = new Date(utc + 8 * 3600 * 1000);
  return `${bj.getFullYear()}-${pad(bj.getMonth() + 1)}-${pad(bj.getDate())}`;
}

function formatTime(value) {
  if (!value) return '--';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

const STATUS_TEXT = {
  success: '成功',
  failure: '失败',
  cancelled: '已取消',
  in_progress: '运行中',
  queued: '排队中',
  waiting: '等待中',
  requested: '已请求',
  completed: '完成',
};

/* ---------------- 登录 ---------------- */

function showLogin(message) {
  $('loginView').hidden = false;
  $('appView').hidden = true;
  $('authState').textContent = '未登录';
  $('authState').classList.add('off');
  $('logoutBtn').hidden = true;
  if (message) {
    const el = $('loginError');
    el.textContent = message;
    el.hidden = false;
  }
}

function logout(showToast = true) {
  state.token = '';
  localStorage.removeItem(TOKEN_KEY);
  clearInterval(state.pollTimer);
  showLogin();
  if (showToast) toast('已退出登录');
}

async function login(token) {
  state.token = token;
  try {
    const cfg = await api('/api/config');
    localStorage.setItem(TOKEN_KEY, token);
    $('loginError').hidden = true;
    await enterAdmin(cfg);
  } catch (err) {
    state.token = '';
    throw err;
  }
}

/* ---------------- 进入后台 ---------------- */

async function enterAdmin(config) {
  state.config = config;
  state.marks = Array.isArray(config.marks)
    ? config.marks.map((m) => ({name: m.name, time: m.time, reason: m.reason}))
    : [];
  state.events = Array.isArray(config.events)
    ? config.events.map((e) => ({time: e.time, duration: e.duration, text: e.text}))
    : [];

  $('loginView').hidden = true;
  $('appView').hidden = false;
  $('authState').textContent = '已登录';
  $('authState').classList.remove('off');
  $('logoutBtn').hidden = false;
  $('repoPill').textContent = config.repo;
  $('repoLink').href = `https://github.com/${config.repo}`;

  renderBgmOptions();
  renderMarks();
  renderEvents();
  syncModeCards();
  $('autoAdd').checked = config?.defaults?.autoAdd !== false;
  syncAutoAdd();

  await Promise.allSettled([refreshRuns(false), refreshReleases(false)]);
  scheduleStockLoad();
}

function renderBgmOptions() {
  const select = $('bgmSelect');
  select.innerHTML = '';
  for (const file of state.config?.bgms || []) {
    const option = document.createElement('option');
    option.value = file;
    option.textContent = BGM_LABELS[file] || file.replace(/\.mp3$/i, '');
    select.appendChild(option);
  }
  const none = document.createElement('option');
  none.value = 'none';
  none.textContent = '无背景音乐';
  select.appendChild(none);

  const preferred = state.config?.defaultBgm || 'StarSky-TwoStepsFromHell.mp3';
  select.value = [...select.options].some((o) => o.value === preferred) ? preferred : select.options[0]?.value || 'none';
  updateBgmPreviewSource();
}

const BGM_LABELS = {
  'StarSky-TwoStepsFromHell.mp3': 'Star Sky · Two Steps From Hell（默认）',
  'Victory-TwoStepsFromHell.mp3': 'Victory · Two Steps From Hell',
  'RiverFlowsInYou-Yiruma.mp3': 'River Flows in You · Yiruma',
  'TheTruthThatYouLeave-Pianoboy.mp3': 'The Truth That You Leave · Pianoboy',
};

function updateBgmPreviewSource() {
  const audio = $('bgmAudio');
  const file = $('bgmSelect').value;
  const repo = state.config?.repo;
  if (!file || file === 'none' || !repo) {
    audio.pause();
    audio.removeAttribute('src');
    return;
  }
  audio.src = `https://raw.githubusercontent.com/${repo}/main/public/bgm/${encodeURIComponent(file)}`;
}

/* ---------------- 自动添加 ---------------- */

function syncAutoAdd() {
  const auto = $('autoAdd').checked;
  const manual = $('manualAdd');
  manual.classList.toggle('dimmed', auto);
  manual.style.opacity = auto ? '0.5' : '';
  manual.style.pointerEvents = auto ? 'none' : '';
  $('autoAddHint').textContent = auto
    ? '已启用自动添加：下方手动内容不会使用，标识股票与盘中事件由大模型按当日盘面数据生成。'
    : '勾选后由大模型根据当日盘面数据自动生成标识股票与盘中事件并显示在视频中；不勾选则使用下方手动填写的内容。';
}

/* ---------------- 标识股票 ---------------- */

function renderMarks() {
  const list = $('markList');
  list.innerHTML = '';
  state.marks.forEach((mark, index) => {
    const row = document.createElement('div');
    row.className = 'mark-row';

    const star = document.createElement('span');
    star.className = 'star';
    star.textContent = '★';

    const name = document.createElement('input');
    name.value = mark.name;
    name.maxLength = state.config?.limits?.maxName || 20;
    name.placeholder = '股票名称';
    name.addEventListener('input', () => {
      mark.name = name.value;
      updateTimeOptions(name.value.trim());
    });

    const time = document.createElement('input');
    time.type = 'text';
    time.list = 'markTimeOptions';
    time.maxLength = 8;
    time.value = mark.time || '';
    time.placeholder = 'HH:MM:SS';
    time.title = '盘面时间：可从下拉选择该股票当天异动时间，也可手动输入';
    time.addEventListener('input', () => {
      mark.time = time.value;
    });

    const reason = document.createElement('input');
    reason.value = mark.reason;
    reason.maxLength = state.config?.limits?.maxReason || 24;
    reason.placeholder = '标识内容（≤24 字）';
    reason.addEventListener('input', () => {
      mark.reason = reason.value;
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.title = '删除';
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      state.marks.splice(index, 1);
      renderMarks();
    });

    row.append(star, name, time, reason, remove);
    list.appendChild(row);
  });

  $('markCount').textContent = String(state.marks.length);
}

function addMarkFromInputs() {
  const name = $('markNameInput').value.replace(/\s/g, '');
  let time = $('markTimeInput').value.trim();
  const reason = $('markReasonInput').value.replace(/\s+/g, ' ').trim();
  if (!name) return toast('请先填写股票名称', 'error');
  const timeMatch = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time);
  if (!timeMatch) return toast('时间格式应为 HH:MM:SS', 'error');
  time = `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}:${timeMatch[3] || '00'}`;
  if (!reason) return toast('请填写标识内容', 'error');
  if (state.marks.length >= (state.config?.limits?.maxMarks || 30) && !state.marks.some((m) => m.name === name)) {
    return toast('最多标识 30 只股票', 'error');
  }

  const existing = state.marks.find((m) => m.name === name && m.time === time);
  if (existing) existing.reason = reason.slice(0, 24);
  else state.marks.push({name: name.slice(0, 20), time, reason: reason.slice(0, 24)});

  $('markNameInput').value = '';
  $('markTimeInput').value = '';
  $('markReasonInput').value = '';
  renderMarks();
  $('markNameInput').focus();
}

async function saveMarks() {
  const marks = state.marks
    .map((m) => ({
      name: String(m.name || '').replace(/\s/g, ''),
      time: String(m.time || '').trim(),
      reason: String(m.reason || '').trim(),
    }))
    .filter((m) => m.name && m.time && m.reason);

  if (marks.length === 0) return toast('至少填写一条标识股票', 'error');

  const btn = $('saveMarksBtn');
  btn.disabled = true;
  try {
    await api('/api/marks', {method: 'PUT', body: {marks}});
    toast('标识股票已保存到仓库，定时任务也会使用');
    $('markHint').textContent = '已保存';
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function clearMarks() {
  if (state.marks.length === 0) return;
  if (!confirm('清空所有标识股票？视频中将不再显示标识。')) return;
  const btn = $('clearMarksBtn');
  btn.disabled = true;
  try {
    await api('/api/marks', {method: 'DELETE'});
    state.marks = [];
    renderMarks();
    toast('已清空标识股票');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

/* ---------------- 盘中事件 ---------------- */

function sortEvents() {
  state.events.sort((a, b) => String(a.time).localeCompare(String(b.time)));
}

function renderEvents() {
  const list = $('eventList');
  list.innerHTML = '';

  state.events.forEach((event, index) => {
    const row = document.createElement('div');
    row.className = 'event-row';

    const time = document.createElement('input');
    time.type = 'time';
    time.step = '1';
    time.value = event.time;
    time.title = '盘面时间';
    time.addEventListener('input', () => {
      event.time = time.value;
    });

    const duration = document.createElement('input');
    duration.type = 'number';
    duration.min = '1';
    duration.max = '60';
    duration.value = String(event.duration);
    duration.title = '显示时长（播放秒数）';
    duration.addEventListener('input', () => {
      event.duration = Math.min(60, Math.max(1, Math.round(Number(duration.value) || 8)));
    });

    const text = document.createElement('input');
    text.type = 'text';
    text.value = event.text;
    text.maxLength = 40;
    text.placeholder = '盘中事件';
    text.addEventListener('input', () => {
      event.text = text.value;
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.title = '删除';
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      state.events.splice(index, 1);
      renderEvents();
    });

    row.append(time, duration, text, remove);
    list.appendChild(row);
  });

  $('eventCount').textContent = String(state.events.length);
}

function addEventFromInputs() {
  const time = $('eventTimeInput').value;
  const duration = Math.min(60, Math.max(1, Math.round(Number($('eventDurationInput').value) || 8)));
  const text = $('eventTextInput').value.trim();
  if (!time) return toast('请选择盘面时间', 'error');
  if (!text) return toast('请填写盘中事件内容', 'error');
  if (state.events.length >= 20) return toast('最多添加 20 条盘中事件', 'error');

  const exists = state.events.some((e) => e.time === time && e.text === text);
  if (exists) return toast('同一时间已有相同事件', 'error');

  state.events.push({time, duration, text: text.slice(0, 40)});
  sortEvents();
  renderEvents();
  $('eventTextInput').value = '';
  $('eventTextInput').focus();
}

async function saveEvents() {
  const events = state.events
    .map((e) => ({time: e.time, duration: e.duration, text: String(e.text || '').trim()}))
    .filter((e) => e.time && e.text);

  const btn = $('saveEventsBtn');
  btn.disabled = true;
  try {
    await api('/api/events', {method: 'PUT', body: {events}});
    toast(events.length ? '盘中事件已保存到仓库' : '盘中事件已清空');
    $('eventHint').textContent = '已保存';
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function clearEvents() {
  if (state.events.length === 0) return;
  if (!confirm('清空所有盘中事件？')) return;
  const btn = $('clearEventsBtn');
  btn.disabled = true;
  try {
    await api('/api/events', {method: 'DELETE'});
    state.events = [];
    renderEvents();
    toast('已清空盘中事件');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

/* ---------------- 股票池自动补全 ---------------- */

function scheduleStockLoad() {
  clearTimeout(state.stocksTimer);
  state.stocksTimer = setTimeout(loadStocks, 250);
}

async function loadStocks() {
  const date = $('dateInput').value || beijingToday();
  try {
    const data = await api(`/api/stocks?date=${encodeURIComponent(date)}`);
    const list = $('stockOptions');
    list.innerHTML = '';
    state.stockTimes = {};
    for (const stock of data.stocks || []) {
      const option = document.createElement('option');
      option.value = stock.name;
      if (stock.symbol) option.label = stock.symbol;
      list.appendChild(option);
      if (Array.isArray(stock.times) && stock.times.length) {
        state.stockTimes[stock.name] = stock.times;
      }
    }
    $('markHint').textContent = data.count ? `当日股票池 ${data.count} 只` : '';
  } catch (err) {
    $('markHint').textContent = err.message;
  }
}

/** 股票名变化时，刷新时间下拉为该股票当天的异动时间。 */
function updateTimeOptions(name) {
  const list = $('markTimeOptions');
  list.innerHTML = '';
  const times = state.stockTimes[name] || [];
  for (const t of times) {
    const option = document.createElement('option');
    option.value = t;
    list.appendChild(option);
  }
  $('markTimeInput').placeholder = times.length ? `HH:MM:SS（如 ${times[0]}）` : 'HH:MM:SS';
}

/* ---------------- 运行记录 ---------------- */

async function refreshRuns(showToast = true) {
  try {
    const data = await api('/api/runs');
    state.runs = data.runs || [];
    renderRuns();
    if (showToast) toast('运行记录已刷新');
  } catch (err) {
    if (showToast) toast(err.message, 'error');
  }
}

function renderRuns() {
  const list = $('runList');
  list.innerHTML = '';
  if (state.runs.length === 0) {
    const li = document.createElement('li');
    li.className = 'run-empty';
    li.textContent = '还没有运行记录。';
    list.appendChild(li);
    return;
  }

  for (const run of state.runs) {
    const li = document.createElement('li');
    li.className = 'run-item';

    const dot = document.createElement('span');
    const statusKey = run.status === 'completed' ? run.conclusion || 'completed' : run.status;
    dot.className = `dot ${statusKey}`;

    const main = document.createElement('div');
    main.className = 'run-main';

    const title = document.createElement('div');
    title.className = 'run-title';
    title.textContent = run.title;

    const sub = document.createElement('div');
    sub.className = 'run-sub';
    const badge = STATUS_TEXT[statusKey] || statusKey || '未知';
    sub.textContent = `#${run.runNumber} · ${badge} · ${formatTime(run.createdAt)}`;

    main.append(title, sub);

    const link = document.createElement('a');
    link.className = 'run-link';
    link.href = run.htmlUrl;
    link.target = '_blank';
    link.rel = 'noreferrer';
    link.textContent = '详情';

    li.append(dot, main, link);
    list.appendChild(li);
  }
}

/* ---------------- 成片 ---------------- */

async function refreshReleases(showToast = true) {
  try {
    const data = await api('/api/releases');
    state.release = (data.releases || [])[0] || null;
    renderRelease();
    if (showToast) toast('成片列表已刷新');
  } catch (err) {
    if (showToast) toast(err.message, 'error');
  }
}

function renderRelease() {
  const wrap = $('videoWrap');
  const meta = $('videoMeta');
  wrap.innerHTML = '';
  meta.innerHTML = '';

  if (!state.release) {
    wrap.className = 'video-wrap empty';
    wrap.textContent = '还没有已发布的成片。渲染完成后这里会显示视频。';
    return;
  }

  const mp4 = state.release.assets.find((a) => /\.mp4$/i.test(a.name));
  const png = state.release.assets.find((a) => /\.png$/i.test(a.name));

  wrap.className = 'video-wrap';
  if (mp4) {
    const video = document.createElement('video');
    video.controls = true;
    video.preload = 'metadata';
    video.playsInline = true;
    video.src = mp4.downloadUrl;
    wrap.appendChild(video);
  } else {
    wrap.classList.add('empty');
    wrap.textContent = '该版本没有 mp4 文件。';
  }

  const left = document.createElement('span');
  left.textContent = `${state.release.tag} · ${formatTime(state.release.createdAt)}`;

  const right = document.createElement('span');
  if (mp4) {
    const dl = document.createElement('a');
    dl.href = mp4.downloadUrl;
    dl.textContent = `下载 ${formatSize(mp4.size)}`;
    right.appendChild(dl);
  }
  if (png) {
    const preview = document.createElement('a');
    preview.href = png.downloadUrl;
    preview.textContent = ' 预览图';
    preview.style.marginLeft = '12px';
    right.appendChild(preview);
  }

  meta.append(left, right);
}

/* ---------------- 触发渲染 ---------------- */

function currentMode() {
  return $('bothModes').checked ? 'both' : state.mode;
}

async function dispatch() {
  const btn = $('dispatchBtn');
  btn.disabled = true;
  $('dispatchHint').textContent = '正在提交…';

  const autoAdd = $('autoAdd').checked;

  const payload = {
    date: $('dateInput').value || '',
    mode: currentMode(),
    duration: Number($('durationInput').value) || 180,
    fps: Number($('fpsSelect').value) || 30,
    resolution: $('resolutionSelect').value || '1080p',
    excludeST: $('excludeST').checked,
    bgm: $('bgmSelect').value || 'none',
    uploadBili: $('uploadBili').checked,
    autoAdd,
    title: $('titleInput').value.trim() || '今日盘面，谁吃肉？谁吃面',
    marks: autoAdd
      ? []
      : state.marks
          .map((m) => ({name: String(m.name || '').replace(/\s/g, ''), reason: String(m.reason || '').trim()}))
          .filter((m) => m.name && m.reason),
    events: autoAdd
      ? []
      : state.events
          .map((e) => ({time: e.time, duration: e.duration, text: String(e.text || '').trim()}))
          .filter((e) => e.time && e.text),
  };

  try {
    await api('/api/dispatch', {method: 'POST', body: payload});
    const modeText = payload.mode === 'both' ? '完整切换 + 仅最终状态' : payload.mode === 'full' ? '完整切换' : '仅最终状态';
    const addText = payload.autoAdd ? '自动添加' : '手动添加';
    toast(`已提交：${modeText} · ${payload.bgm === 'none' ? '无音乐' : payload.bgm.replace(/\.mp3$/i, '')} · ${addText}`);
    $('dispatchHint').textContent = '已进入队列，约 1 分钟可在右侧看到运行状态。';
    startPolling();
  } catch (err) {
    toast(err.message, 'error');
    $('dispatchHint').textContent = '提交失败';
  } finally {
    btn.disabled = false;
  }
}

function startPolling() {
  clearInterval(state.pollTimer);
  let ticks = 0;
  const tick = async () => {
    ticks++;
    await refreshRuns(false);
    if (ticks % 3 === 0) await refreshReleases(false);
    if (ticks >= 24) clearInterval(state.pollTimer);
  };
  state.pollTimer = setInterval(tick, 10000);
  setTimeout(tick, 4000);
}

/* ---------------- 事件绑定 ---------------- */

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const token = $('tokenInput').value.trim();
  if (!token) return;
  try {
    await login(token);
    toast('登录成功');
  } catch (err) {
    const el = $('loginError');
    el.textContent = err.message;
    el.hidden = false;
  }
});

$('logoutBtn').addEventListener('click', () => logout());

$('modeGrid').addEventListener('click', (event) => {
  const card = event.target.closest('.mode-card');
  if (!card) return;
  state.mode = card.dataset.mode === 'final' ? 'final' : 'full';
  syncModeCards();
});

function syncModeCards() {
  for (const card of $('modeGrid').querySelectorAll('.mode-card')) {
    card.classList.toggle('selected', card.dataset.mode === state.mode);
    const input = card.querySelector('input');
    if (input) input.checked = card.dataset.mode === state.mode;
  }
}

$('dateInput').addEventListener('change', scheduleStockLoad);
$('autoDateBtn').addEventListener('click', () => {
  $('dateInput').value = '';
  scheduleStockLoad();
  toast('已切换为自动探测最近归档');
});

$('addMarkBtn').addEventListener('click', addMarkFromInputs);
$('markNameInput').addEventListener('input', () => {
  updateTimeOptions($('markNameInput').value.replace(/\s/g, ''));
});
$('markNameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('markTimeInput').focus();
  }
});
$('markTimeInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('markReasonInput').focus();
  }
});
$('markReasonInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    addMarkFromInputs();
  }
});

$('saveMarksBtn').addEventListener('click', saveMarks);
$('clearMarksBtn').addEventListener('click', clearMarks);

$('addEventBtn').addEventListener('click', addEventFromInputs);
$('eventTextInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    addEventFromInputs();
  }
});
$('saveEventsBtn').addEventListener('click', saveEvents);
$('clearEventsBtn').addEventListener('click', clearEvents);

$('bgmSelect').addEventListener('change', updateBgmPreviewSource);
$('autoAdd').addEventListener('change', syncAutoAdd);
$('previewBgmBtn').addEventListener('click', () => {
  const audio = $('bgmAudio');
  if (!audio.src) return toast('该选项没有音频', 'error');
  audio.hidden = false;
  if (audio.paused) audio.play().catch(() => toast('试听失败，可稍后直接渲染', 'error'));
  else audio.pause();
});

$('renderForm').addEventListener('submit', (event) => {
  event.preventDefault();
  dispatch();
});

$('refreshRunsBtn').addEventListener('click', () => refreshRuns(true));
$('refreshReleasesBtn').addEventListener('click', () => refreshReleases(true));

/* ---------------- 启动 ---------------- */

(async function boot() {
  if (!state.token) return showLogin();
  try {
    const cfg = await api('/api/config');
    await enterAdmin(cfg);
  } catch {
    showLogin('登录已失效，请重新输入口令');
  }
})();
