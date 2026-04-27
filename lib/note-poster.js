/**
 * note.com への記事投稿自動化
 *
 * noteエディタの機能を正しく使う:
 *   - 「大見出し」ボタン → セクション見出し（H2）
 *   - 「区切り線」ボタン → セクション区切り
 *   - 「画像」ボタン → 画像挿入（ファイルアップロード）
 *   - 「画像を追加」（上部）→ サムネイル/アイキャッチ
 *   - Cmd+B → 太字
 *   - 改行制御 → 不要な空行を入れない
 */

import { chromium } from 'playwright';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CHROME_PROFILE = resolve(__dirname, '..', '.chrome-profile-note');
const NOTE_LOGIN_URL = 'https://note.com/login';
const NOTE_NEW_ARTICLE_URL = 'https://note.com/notes/new';

// ─── ログイン ───

async function ensureLoggedIn(page, credentials) {
  await page.goto(NOTE_NEW_ARTICLE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3000);

  const currentUrl = page.url();
  if (currentUrl.includes('/edit') || currentUrl.includes('/new')) {
    console.log('  -> note.com ログイン済み');
    return;
  }

  console.log('  -> note.com にログイン中...');
  if (!currentUrl.includes('/login')) {
    await page.goto(NOTE_LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
  }

  // メールアドレス
  const emailInput = page.getByRole('textbox', { name: /メール|note ID|mail/i });
  await emailInput.fill(credentials.email);
  await page.waitForTimeout(300);

  // パスワード
  const passInput = page.getByRole('textbox', { name: /パスワード/i });
  await passInput.fill(credentials.password);
  await page.waitForTimeout(300);

  // ログインボタン
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.waitForTimeout(5000);

  if (page.url().includes('/login')) {
    throw new Error('ログインに失敗しました');
  }
  console.log('  -> ログイン成功');
}

// ─── メイン投稿関数 ───

export async function postToNote({ articleTitle, articleSections, screenshots, thumbnailPath, hashtags, credentials, isDryRun }) {
  const context = await chromium.launchPersistentContext(CHROME_PROFILE, {
    headless: false,
    args: ['--disable-blink-features=AutomationControlled'],
    viewport: { width: 1280, height: 900 },
  });

  const page = context.pages()[0] || await context.newPage();

  try {
    // 1. ログイン
    await ensureLoggedIn(page, credentials);

    // 2. 記事作成ページへ
    if (!page.url().includes('/edit') && !page.url().includes('/new')) {
      await page.goto(NOTE_NEW_ARTICLE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    }
    await page.waitForTimeout(3000);
    console.log('  -> エディタURL: ' + page.url());

    // 3. サムネイル（アイキャッチ画像）を設定 — YouTubeサムネイルを使用
    if (thumbnailPath && existsSync(thumbnailPath)) {
      console.log('  -> サムネイルを設定中（YouTubeサムネイル）...');
      await setThumbnail(page, thumbnailPath);
    } else if (screenshots && screenshots.length > 0 && existsSync(screenshots[0].path)) {
      console.log('  -> サムネイルを設定中（スクリーンショット代用）...');
      await setThumbnail(page, screenshots[0].path);
    }

    // 4. タイトル入力
    console.log('  -> タイトル入力: ' + articleTitle);
    const titleBox = page.getByRole('textbox', { name: '記事タイトル' });
    await titleBox.click();
    await titleBox.fill(articleTitle);
    await page.waitForTimeout(500);

    // 5. 本文エリアにフォーカス
    const bodyBox = page.locator('[contenteditable="true"]').last();
    await bodyBox.click();
    await page.waitForTimeout(500);

    // 6. セクションごとに入力
    for (const section of articleSections) {
      if (section.type === 'text') {
        await inputFormattedText(page, section.content);
      } else if (section.type === 'image') {
        const idx = section.screenshotIndex;
        // サムネに使った0番は本文では1番から
        if (screenshots && idx < screenshots.length && existsSync(screenshots[idx].path)) {
          console.log('  -> 画像挿入: screenshot_' + (idx + 1) + '.png');
          await insertImage(page, screenshots[idx].path);
        }
      }
    }

    console.log('  -> 本文入力完了');
    await page.waitForTimeout(2000);

    // 7. 下書き保存 or 公開
    if (isDryRun) {
      // 下書き保存
      const draftBtn = page.getByRole('button', { name: '下書き保存' });
      if (await draftBtn.count() > 0) {
        await draftBtn.click();
        await page.waitForTimeout(3000);
      }
      console.log('[DRY RUN] 下書き保存しました。noteで確認してください。');
      console.log('  -> URL: ' + page.url());
    } else {
      // 公開に進む
      console.log('  -> 公開に進む...');
      const publishBtn = page.getByRole('button', { name: '公開に進む' });
      await publishBtn.click();
      await page.waitForTimeout(3000);

      // ハッシュタグを入力
      if (hashtags && hashtags.length > 0) {
        console.log('  -> ハッシュタグを入力: ' + hashtags.join(', '));
        const tagInput = page.locator('input[placeholder*="タグ"], input[placeholder*="ハッシュタグ"], input[name*="tag"]');
        if (await tagInput.count() > 0) {
          for (const tag of hashtags) {
            await tagInput.first().fill(tag);
            await page.keyboard.press('Enter');
            await page.waitForTimeout(300);
          }
        } else {
          // フォールバック: タグ入力欄をテキストで探す
          const tagArea = page.locator('text=タグ').locator('..').locator('input');
          if (await tagArea.count() > 0) {
            for (const tag of hashtags) {
              await tagArea.first().fill(tag);
              await page.keyboard.press('Enter');
              await page.waitForTimeout(300);
            }
          }
        }
      }
      await page.waitForTimeout(1000);

      // 「公開」「投稿する」ボタンをクリック
      const confirmBtn = page.getByRole('button', { name: /^公開$|投稿する|公開する/ });
      if (await confirmBtn.count() > 0) {
        await confirmBtn.first().click();
        await page.waitForTimeout(5000);
      }
      console.log('[SUCCESS] 公開完了');
    }

    return { success: true, url: page.url() };

  } catch (err) {
    const errorPath = resolve(__dirname, '..', 'error-' + Date.now() + '.png');
    await page.screenshot({ path: errorPath, fullPage: true }).catch(() => {});
    throw new Error('note投稿エラー: ' + err.message + '\nスクリーンショット: ' + errorPath);
  } finally {
    await context.close();
  }
}

// ─── サムネイル（アイキャッチ）設定 ───

async function setThumbnail(page, imagePath) {
  try {
    // AIと相談ダイアログが開いていたら閉じる
    const aiCloseBtn = page.locator('button:has-text("AIと相談") + button, dialog button:has-text("閉じる")');
    if (await aiCloseBtn.count() > 0) {
      await aiCloseBtn.first().click().catch(() => {});
      await page.waitForTimeout(500);
    }

    // 「画像を追加」ボタンをクリック → ドロップダウンが出る
    const addImageBtn = page.getByRole('button', { name: '画像を追加' });
    if (await addImageBtn.count() === 0) return;
    await addImageBtn.click();
    await page.waitForTimeout(1000);

    // 「画像をアップロード」をクリック
    const uploadOption = page.locator('text=画像をアップロード');
    if (await uploadOption.count() > 0) {
      // file inputのイベントを待ちつつクリック
      const [fileChooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null),
        uploadOption.first().click(),
      ]);
      if (fileChooser) {
        await fileChooser.setFiles(imagePath);
        await page.waitForTimeout(3000);
        console.log('  -> サムネイル画像アップロード完了');

        // トリミングダイアログ → 「適用」「完了」ボタン
        const applyBtn = page.getByRole('button', { name: /完了|適用|保存|決定/i });
        if (await applyBtn.count() > 0) {
          await applyBtn.first().click();
          await page.waitForTimeout(2000);
        }
        console.log('  -> サムネイル設定完了');
        return;
      }
    }

    // フォールバック: ドロップダウンが出ずに直接input[type=file]が出る場合
    const fileInput = page.locator('input[type="file"]');
    if (await fileInput.count() > 0) {
      await fileInput.first().setInputFiles(imagePath);
      await page.waitForTimeout(3000);
      console.log('  -> サムネイル設定完了（フォールバック）');
    } else {
      // ドロップダウンを閉じる（Escapeキー）
      await page.keyboard.press('Escape');
      console.warn('  -> サムネイル: アップロード方法が見つかりません。スキップ。');
    }
  } catch (err) {
    // エラーでもダイアログを閉じて続行
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(500);
    console.warn('  -> サムネイル設定失敗: ' + err.message);
  }
}

// ─── テキスト入力（noteエディタ機能を使用） ───

async function inputFormattedText(page, text) {
  const lines = text.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // --- 区切り線（━━━） ---
    if (/^[━─]{3,}$/.test(line)) {
      await insertViaMenu(page, '区切り線');
      continue;
    }

    // --- 見出し行（■ xxx） ---
    if (line.startsWith('\u25a0 ') || line.startsWith('## ')) {
      const headingText = line.replace(/^(\u25a0\s*|##\s*)/, '').trim();
      // まずメニューから「大見出し」を選択
      await insertViaMenu(page, '大見出し');
      // 見出しテキストを入力
      await page.keyboard.type(headingText, { delay: 5 });
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);
      continue;
    }

    // --- 空行（連続しすぎないよう制御） ---
    if (line === '') {
      // 前の行も空行なら入力しない（二重空行防止）
      if (i > 0 && lines[i - 1].trim() === '') continue;
      await page.keyboard.press('Enter');
      await page.waitForTimeout(50);
      continue;
    }

    // --- **太字マーカー** を含む行 → noteのCmd+B太字に変換 ---
    if (line.includes('**')) {
      await typeLineWithBoldMarkers(page, line);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(50);
      continue;
    }

    // --- 太字を含む行（✅ や STEP を太字にする） ---
    if (line.startsWith('\u2705 ') || /^STEP \d/.test(line)) {
      await typeBoldLine(page, line);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(50);
      continue;
    }

    // --- 通常テキスト ---
    await page.keyboard.type(line, { delay: 3 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(50);
  }
}

// ─── メニューからアイテムを挿入 ───

async function insertViaMenu(page, itemName) {
  try {
    // 「メニューを開く」ボタンをクリック
    const menuBtn = page.getByRole('button', { name: 'メニューを開く' });
    if (await menuBtn.count() > 0) {
      await menuBtn.click();
      await page.waitForTimeout(500);
    }

    // メニューアイテムをクリック
    const item = page.getByRole('button', { name: itemName, exact: true });
    if (await item.count() > 0) {
      await item.click();
      await page.waitForTimeout(500);
    } else {
      // メニューが開かなかった場合はフォールバック
      console.warn('  -> メニュー「' + itemName + '」が見つかりません');
      // メニューを閉じる
      const closeBtn = page.getByRole('button', { name: 'メニューを閉じる' });
      if (await closeBtn.count() > 0) await closeBtn.click();
    }
  } catch (err) {
    console.warn('  -> メニュー操作失敗: ' + err.message);
  }
}

// ─── **マーカー** → Cmd+B 太字変換 ───

async function typeLineWithBoldMarkers(page, line) {
  // **太字部分** を分割してCmd+Bで太字にする
  const parts = line.split(/(\*\*[^*]+\*\*)/);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**')) {
      // 太字部分: Cmd+B ON → 入力 → Cmd+B OFF
      const boldText = part.slice(2, -2);
      await page.keyboard.down('Meta');
      await page.keyboard.press('b');
      await page.keyboard.up('Meta');
      await page.keyboard.type(boldText, { delay: 3 });
      await page.keyboard.down('Meta');
      await page.keyboard.press('b');
      await page.keyboard.up('Meta');
    } else {
      // 通常テキスト
      await page.keyboard.type(part, { delay: 3 });
    }
  }
}

// ─── 太字を含む行を入力 ───

async function typeBoldLine(page, line) {
  if (line.startsWith('\u2705 ')) {
    // ✅ を太字で入力
    await page.keyboard.down('Meta');
    await page.keyboard.press('b');
    await page.keyboard.up('Meta');
    await page.keyboard.type('\u2705 ', { delay: 3 });
    await page.keyboard.down('Meta');
    await page.keyboard.press('b');
    await page.keyboard.up('Meta');
    // 残りのテキスト
    await page.keyboard.type(line.substring(2), { delay: 3 });
  } else if (/^STEP \d/.test(line)) {
    // STEP N：部分を太字に
    const colonIdx = line.indexOf('：') !== -1 ? line.indexOf('：') + 1 : line.indexOf(':') !== -1 ? line.indexOf(':') + 1 : -1;
    if (colonIdx > 0) {
      const boldPart = line.substring(0, colonIdx);
      const rest = line.substring(colonIdx);
      await page.keyboard.down('Meta');
      await page.keyboard.press('b');
      await page.keyboard.up('Meta');
      await page.keyboard.type(boldPart, { delay: 3 });
      await page.keyboard.down('Meta');
      await page.keyboard.press('b');
      await page.keyboard.up('Meta');
      await page.keyboard.type(rest, { delay: 3 });
    } else {
      await page.keyboard.type(line, { delay: 3 });
    }
  } else {
    await page.keyboard.type(line, { delay: 3 });
  }
}

// ─── 画像挿入 ───

async function insertImage(page, imagePath) {
  try {
    // メニューから「画像」を選択
    await insertViaMenu(page, '画像');
    await page.waitForTimeout(1000);

    // ファイル入力が表示されるのを待つ
    const fileInput = page.locator('input[type="file"]');
    if (await fileInput.count() > 0) {
      await fileInput.last().setInputFiles(imagePath);
      await page.waitForTimeout(3000);
      console.log('  -> 画像アップロード完了');
    } else {
      console.warn('  -> ファイル入力が見つかりません');
    }
  } catch (err) {
    console.warn('  -> 画像挿入失敗: ' + err.message);
  }
}
