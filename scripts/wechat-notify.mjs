#!/usr/bin/env node
/**
 * 企业微信群机器人通知。
 *
 * 用法：
 *   WECOM_WEBHOOK_URL='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxx' \
 *     node scripts/wechat-notify.mjs out/notify.md
 *
 * 未配置 Webhook、读取失败或发送失败都不影响工作流，均以退出码 0 结束。
 */
import {readFileSync} from 'node:fs';
import process from 'node:process';

const url = process.env.WECOM_WEBHOOK_URL?.trim();
if (!url) {
  console.log('[notify] 未配置 WECOM_WEBHOOK_URL，跳过通知');
  process.exit(0);
}

const file = process.argv[2];
if (!file) {
  console.log('[notify] 用法：node scripts/wechat-notify.mjs <markdown 文件>');
  process.exit(0);
}

let content = '';
try {
  content = readFileSync(file, 'utf8').trim();
} catch (err) {
  console.log(`[notify] 读取内容失败：${err.message}`);
  process.exit(0);
}
if (!content) {
  console.log('[notify] 通知内容为空，跳过');
  process.exit(0);
}

try {
  const res = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({msgtype: 'markdown', markdown: {content: content.slice(0, 4000)}}),
  });
  const body = await res.text().catch(() => '');
  if (!res.ok) {
    console.log(`[notify] 企业微信返回 HTTP ${res.status}：${body.slice(0, 200)}`);
  } else {
    console.log(`[notify] 已发送企业微信通知：${body.slice(0, 200)}`);
  }
} catch (err) {
  console.log(`[notify] 发送失败：${err.message}`);
}

process.exit(0);
