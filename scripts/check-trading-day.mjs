#!/usr/bin/env node
/**
 * 交易日判定：复用 one_minute_recap 的「东方财富财经早餐存在性」逻辑。
 *
 * 用法：
 *   node scripts/check-trading-day.mjs            # 用北京时间今天
 *   node scripts/check-trading-day.mjs "12月11日"  # 指定中文日期
 *
 * 退出码：0 = 交易日（找到「东方财富财经早餐 <cnDate>」），1 = 非交易日。
 */
import process from 'node:process';

const API_BASE =
  'https://np-listapi.eastmoney.com/comm/web/getNewsByColumns' +
  '?client=web&biz=web_news_col&column=344&order=1&needInteractData=0' +
  '&page_index=%d&page_size=%d&req_trace=%s' +
  '&fields=code,showTime,title,mediaName,summary,image,url,uniqueUrl,Np_dst' +
  '&types=1,20&callback=_emcb';

const REFERER = 'https://finance.eastmoney.com/a/ccjdd.html';
const PAGE_SIZE = 150;
const MAX_PAGES = 3;

/** 北京时间今天的中文月日，如 "12月13日"。 */
function cnDateNow() {
  const t = new Date(Date.now() + 8 * 3600 * 1000);
  return `${t.getUTCMonth() + 1}月${t.getUTCDate()}日`;
}

/** 去掉 JSONP 包装并解析东财接口返回的 list。 */
function parseEastmoney(text) {
  let t = String(text).trim();
  t = t.replace(/^_emcb\(/, '');
  t = t.replace(/\);?$/, '');
  try {
    const data = JSON.parse(t);
    return data?.data?.list ?? [];
  } catch {
    return [];
  }
}

const cnDate = process.argv[2] || cnDateNow();
const target = `东方财富财经早餐 ${cnDate}`;

let found = false;
for (let page = 1; page <= MAX_PAGES; page++) {
  const url = API_BASE.replace('%d', String(page))
    .replace('%d', String(PAGE_SIZE))
    .replace('%s', String(Date.now()));
  let res;
  try {
    res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Referer: REFERER,
      },
    });
  } catch (err) {
    console.error(`[trading] 东财接口请求失败(第${page}页): ${err.message}`);
    continue;
  }
  if (!res.ok) {
    console.error(`[trading] 东财接口 HTTP ${res.status}(第${page}页)`);
    continue;
  }
  const items = parseEastmoney(await res.text());
  if (items.some((it) => String(it.title ?? '').includes(target))) {
    found = true;
    break;
  }
  if (items.length < PAGE_SIZE) break;
}

if (found) {
  console.log(`[trading] ${cnDate} 是交易日（找到「${target}」）`);
  process.exit(0);
}
console.log(`[trading] ${cnDate} 不是交易日（未找到「${target}」）`);
process.exit(1);
