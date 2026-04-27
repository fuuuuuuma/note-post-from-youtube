/**
 * YouTube ユーティリティ
 *  - URLから videoId 抽出
 *  - oEmbed でタイトル取得（APIキー不要）
 *  - yt-dlp で文字起こし(VTT)取得
 *  - サムネイル画像ダウンロード
 *  - 動画フレーム抽出（yt-dlp + ffmpeg）
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync, existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));

export function extractVideoIdFromUrl(url) {
  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /\/shorts\/([a-zA-Z0-9_-]{11})/,
    /\/embed\/([a-zA-Z0-9_-]{11})/,
  ];
  for (const p of patterns) {
    const m = url.match(p);
    if (m) return m[1];
  }
  // 11文字IDが直接渡された場合
  if (/^[a-zA-Z0-9_-]{11}$/.test(url)) return url;
  return null;
}

export async function fetchVideoTitleViaOEmbed(videoId) {
  try {
    const url = 'https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=' + videoId + '&format=json';
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    return data.title || null;
  } catch {
    return null;
  }
}

export async function downloadThumbnail(videoId, outputDir) {
  const urls = [
    'https://img.youtube.com/vi/' + videoId + '/maxresdefault.jpg',
    'https://img.youtube.com/vi/' + videoId + '/sddefault.jpg',
    'https://img.youtube.com/vi/' + videoId + '/hqdefault.jpg',
  ];
  const filePath = resolve(outputDir, 'thumbnail.jpg');
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok && res.headers.get('content-type')?.includes('image')) {
        const buffer = Buffer.from(await res.arrayBuffer());
        if (buffer.length > 5000) {
          writeFileSync(filePath, buffer);
          console.log('  -> サムネイルDL完了 (' + Math.round(buffer.length / 1024) + 'KB)');
          return filePath;
        }
      }
    } catch { /* 次のURLを試す */ }
  }
  console.warn('  -> サムネイル取得失敗');
  return null;
}

export async function getTranscript(videoId) {
  const tmpDir = resolve(__dirname, '..', '.tmp-subs');
  if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });

  const videoUrl = 'https://www.youtube.com/watch?v=' + videoId;
  const outputTemplate = resolve(tmpDir, videoId);

  try {
    await execFileAsync('yt-dlp', [
      '--write-auto-sub',
      '--sub-lang', 'ja',
      '--sub-format', 'vtt',
      '--skip-download',
      '--no-overwrites',
      '-o', outputTemplate,
      videoUrl,
    ], { timeout: 30000 });

    const vttPath = outputTemplate + '.ja.vtt';
    if (!existsSync(vttPath)) {
      console.log('  -> 日本語字幕なし。英語を試します...');
      await execFileAsync('yt-dlp', [
        '--write-auto-sub',
        '--sub-lang', 'en',
        '--sub-format', 'vtt',
        '--skip-download',
        '--no-overwrites',
        '-o', outputTemplate,
        videoUrl,
      ], { timeout: 30000 }).catch(() => {});
      const enPath = outputTemplate + '.en.vtt';
      if (existsSync(enPath)) {
        const result = parseVTT(readFileSync(enPath, 'utf-8'));
        unlinkSync(enPath);
        return result;
      }
      return null;
    }

    const vttContent = readFileSync(vttPath, 'utf-8');
    unlinkSync(vttPath);
    return parseVTT(vttContent);
  } catch (err) {
    console.warn('[WARN] yt-dlp字幕取得エラー: ' + err.message);
    return null;
  }
}

export async function captureScreenshots(videoId, timestamps, outputDir) {
  const ssDir = resolve(outputDir, 'screenshots');
  if (!existsSync(ssDir)) mkdirSync(ssDir, { recursive: true });

  const screenshots = [];
  const videoUrl = 'https://www.youtube.com/watch?v=' + videoId;

  try {
    const { stdout: streamUrl } = await execFileAsync('yt-dlp', [
      '-f', 'bv*[height<=720]+ba/b[height<=720]/b',
      '--get-url',
      videoUrl,
    ], { timeout: 30000 });

    const videoStreamUrl = streamUrl.trim().split('\n')[0];
    if (!videoStreamUrl) return screenshots;

    for (let i = 0; i < timestamps.length; i++) {
      const seconds = Math.floor(timestamps[i]);
      const filePath = resolve(ssDir, 'screenshot_' + (i + 1) + '.png');
      try {
        await execFileAsync('ffmpeg', [
          '-ss', String(seconds),
          '-i', videoStreamUrl,
          '-frames:v', '1',
          '-q:v', '2',
          '-y',
          filePath,
        ], { timeout: 30000 });
        if (existsSync(filePath)) {
          screenshots.push({ time: seconds, path: filePath, index: i + 1 });
        }
      } catch (err) {
        console.warn('  -> フレーム抽出失敗 (' + seconds + 's): ' + err.message);
      }
    }
  } catch (err) {
    console.warn('[WARN] スクリーンショット取得エラー: ' + err.message);
  }
  return screenshots;
}

export function pickScreenshotTimestamps(transcript, intervalMinutes, maxCount) {
  if (!intervalMinutes) intervalMinutes = 3;
  if (!maxCount) maxCount = 5;
  if (!transcript || transcript.length === 0) return [];

  const lastEntry = transcript[transcript.length - 1];
  const totalDuration = lastEntry.start + (lastEntry.duration || 0);
  const intervalSec = intervalMinutes * 60;
  const timestamps = [];
  for (let t = 30; t < totalDuration && timestamps.length < maxCount; t += intervalSec) {
    timestamps.push(t);
  }
  return timestamps;
}

export function transcriptToText(transcript) {
  if (!transcript || transcript.length === 0) return '';
  return transcript.map((e) => e.text).join('');
}

// --- VTT パーサー ---

function parseVTT(vttContent) {
  const entries = [];
  const lines = vttContent.split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].includes('-->')) i++;

  while (i < lines.length) {
    const line = lines[i].trim();
    const timeMatch = line.match(/(\d{2}:\d{2}:\d{2}\.\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}\.\d{3})/);
    if (timeMatch) {
      const start = parseTimestamp(timeMatch[1]);
      const end = parseTimestamp(timeMatch[2]);
      const duration = end - start;
      i++;
      const textLines = [];
      while (i < lines.length && lines[i].trim() !== '') {
        const cleaned = lines[i].trim().replace(/<[^>]+>/g, '').trim();
        if (cleaned && !cleaned.match(/^\d{2}:\d{2}/)) textLines.push(cleaned);
        i++;
      }
      const text = textLines.join(' ').trim();
      if (text && (entries.length === 0 || entries[entries.length - 1].text !== text)) {
        entries.push({ start, duration, text });
      }
    }
    i++;
  }
  return entries;
}

function parseTimestamp(ts) {
  const parts = ts.split(':');
  return parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + parseFloat(parts[2]);
}
