/**
 * note-post-from-youtube
 *
 * 使い方:
 *   node index.js <YouTube URL> [--dry-run] [--draft]
 *
 * 流れ:
 *   1. YouTube URL から videoId / タイトルを取得
 *   2. yt-dlp で文字起こし(VTT)を取得
 *   3. サムネイル画像をダウンロード
 *   4. 動画フレームを数枚抽出（記事内画像用）
 *   5. Claude Sonnet 4.6 で文字起こし+一般知識から記事生成
 *   6. note.com に Playwright で投稿（--dry-run なら下書きのみ）
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

// .env を自動読み込み
const __dirname_early = dirname(fileURLToPath(import.meta.url));
try {
  const envContent = readFileSync(resolve(__dirname_early, '.env'), 'utf-8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
} catch { /* .env が無い場合は無視 */ }

import {
  extractVideoIdFromUrl,
  fetchVideoTitleViaOEmbed,
  getTranscript,
  captureScreenshots,
  pickScreenshotTimestamps,
  transcriptToText,
  downloadThumbnail,
} from './lib/youtube.js';
import { generateTitle, generateArticle } from './lib/article-generator.js';
import { postToNote } from './lib/note-poster.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(resolve(__dirname, 'config.json'), 'utf-8'));

const args = process.argv.slice(2);
const isDryRun = args.includes('--dry-run');
const isDraft = args.includes('--draft');
const youtubeUrl = args.find((a) => /youtu\.?be/.test(a));

if (!youtubeUrl) {
  console.error('Usage: node index.js <YouTube URL> [--dry-run] [--draft]');
  process.exit(1);
}

const credentials = {
  email: process.env.NOTE_EMAIL || '',
  password: process.env.NOTE_PASSWORD || '',
};

async function main() {
  const videoId = extractVideoIdFromUrl(youtubeUrl);
  if (!videoId) {
    console.error('[ERROR] YouTube URL から videoId を抽出できませんでした: ' + youtubeUrl);
    process.exit(1);
  }
  console.log('[INFO] videoId: ' + videoId);

  const today = new Date().toISOString().slice(0, 10);
  const dataDir = resolve(__dirname, 'data', today + '_' + videoId);
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

  // 1. 動画タイトルを取得
  console.log('[STEP 1] YouTube動画タイトルを取得中...');
  const youtubeTitle = await fetchVideoTitleViaOEmbed(videoId);
  if (youtubeTitle) console.log('  -> タイトル: ' + youtubeTitle);

  // 2. 文字起こしを取得
  console.log('[STEP 2] yt-dlp で文字起こしを取得中...');
  const transcript = await getTranscript(videoId);
  let transcriptText = '';
  if (transcript && transcript.length > 0) {
    transcriptText = transcriptToText(transcript);
    console.log('  -> 字幕エントリ数: ' + transcript.length + ' (' + transcriptText.length + '文字)');
    writeFileSync(resolve(dataDir, 'transcript.txt'), transcriptText);
  } else {
    console.warn('[WARN] 字幕が取得できませんでした。記事品質が下がります。');
  }

  // 3. サムネイル
  console.log('[STEP 3] サムネイルを取得中...');
  const thumbnailPath = await downloadThumbnail(videoId, dataDir);

  // 4. スクリーンショット（任意）
  let screenshots = [];
  if (transcript && transcript.length > 0 && config.maxScreenshots > 0) {
    console.log('[STEP 4] 動画フレームを抽出中...');
    const timestamps = pickScreenshotTimestamps(
      transcript,
      config.screenshotIntervalMinutes,
      config.maxScreenshots
    );
    if (timestamps.length > 0) {
      screenshots = await captureScreenshots(videoId, timestamps, dataDir);
      console.log('  -> スクリーンショット ' + screenshots.length + '枚');
    }
  }

  // 5. 記事生成
  console.log('[STEP 5] note記事を生成中（Claude Sonnet 4.6）...');
  const articleTitle = await generateTitle(youtubeTitle || videoId, transcriptText);
  const articleSections = await generateArticle({
    youtubeTitle: youtubeTitle || videoId,
    transcriptText,
    videoId,
    channelCTA: config.channelCTA || '',
    screenshots,
  });

  // 6. 出力ファイル保存
  const articleText = articleSections
    .map((s) => (s.type === 'text' ? s.content : '[画像: screenshot_' + (s.screenshotIndex + 1) + '.png]'))
    .join('\n\n');
  writeFileSync(resolve(dataDir, 'article.txt'), 'タイトル: ' + articleTitle + '\n\n' + articleText);
  writeFileSync(
    resolve(dataDir, 'meta.json'),
    JSON.stringify({ videoId, youtubeTitle, articleTitle, screenshotCount: screenshots.length }, null, 2)
  );

  console.log('');
  console.log('========== 生成された記事 ==========');
  console.log('タイトル: ' + articleTitle);
  console.log('セクション数: ' + articleSections.length);
  console.log('文字数: 約' + articleText.length);
  console.log('データ保存先: ' + dataDir);
  console.log('=====================================');
  console.log('');

  // 7. 投稿
  if (isDryRun && !isDraft) {
    console.log('[DRY RUN] ブラウザは開かず終了。--draft で下書き保存できます。');
    return;
  }

  if (!credentials.email || !credentials.password) {
    console.error('[ERROR] .env の NOTE_EMAIL / NOTE_PASSWORD を設定してください');
    process.exit(1);
  }

  const mode = isDraft ? '下書き保存' : '公開';
  console.log('[STEP 6] note.com に' + mode + '中...');
  await postToNote({
    articleTitle,
    articleSections,
    screenshots,
    thumbnailPath,
    hashtags: generateHashtags(youtubeTitle),
    credentials,
    isDryRun: isDraft,
  });
  console.log('[DONE] note.com への' + mode + '完了');
}

function generateHashtags(title) {
  // 受け取り手は自分の運用に合わせて書き換える前提のシンプルなデフォルト
  const tags = ['AI'];
  if (title && /Claude/i.test(title)) tags.push('Claude');
  if (title && /ChatGPT/i.test(title)) tags.push('ChatGPT');
  if (title && /Gemini/i.test(title)) tags.push('Gemini');
  return [...new Set(tags)].slice(0, 5);
}

main().catch((err) => {
  console.error('[FATAL]', err);
  process.exit(1);
});
