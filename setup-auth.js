/**
 * note.com 認証セットアップ
 *
 * Chromium の userDataDir にプロファイルを保存する方式。
 * 使い方:
 *   1. node setup-auth.js を実行
 *   2. ブラウザが開くのでログイン
 *   3. ダッシュボードが表示されたら Enter
 */

import { chromium } from 'playwright';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createInterface } from 'readline';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CHROME_PROFILE = resolve(__dirname, '.chrome-profile-note');

async function main() {
  console.log('=== note.com 認証セットアップ ===');
  console.log('');

  if (existsSync(resolve(CHROME_PROFILE, 'Default'))) {
    console.log('[INFO] 既存のプロファイルが見つかりました。更新します。');
  } else {
    console.log('[INFO] 新規プロファイルを作成します。');
  }

  console.log('');
  console.log('ブラウザが開きます。');
  console.log('-> note.com にログインしてください');
  console.log('-> ダッシュボードが表示されたらOK');
  console.log('');

  const context = await chromium.launchPersistentContext(CHROME_PROFILE, {
    headless: false,
    args: ['--disable-blink-features=AutomationControlled'],
    viewport: { width: 1280, height: 800 },
  });

  const page = context.pages()[0] || await context.newPage();
  await page.goto('https://note.com/login');
  await page.waitForLoadState('networkidle');

  console.log('ログイン完了後、Enterキーを押してください...');

  const rl = createInterface({ input: process.stdin });
  await new Promise((r) => rl.on('line', r));
  rl.close();

  const url = page.url();
  if (url.includes('note.com') && !url.includes('/login')) {
    console.log('[OK] note.com へのログインを確認しました');
    console.log('[OK] プロファイル保存先: ' + CHROME_PROFILE);
  } else {
    console.warn('[WARN] ログインできていない可能性があります');
    console.warn('[WARN] 現在のURL: ' + url);
  }

  await context.close();
  console.log('');
  console.log('セットアップ完了！');
}

main().catch(console.error);
