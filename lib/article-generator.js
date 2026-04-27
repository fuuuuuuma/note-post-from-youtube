/**
 * note記事の生成（YouTube文字起こし＋一般知識のみ）
 *
 * 元のbotにあった「台本（Google Docs）」「プレゼント」「LINE誘導」のロジックは削除済み。
 * 受け取り手は自分の運用に合わせて prompt や CTA をカスタマイズしてください。
 */

import Anthropic from '@anthropic-ai/sdk';

const DIVIDER = '━━━━━━━━━━━━━━━━━━';

let _client = null;
function getClient() {
  if (!_client) _client = new Anthropic();
  return _client;
}

// ─── タイトル ───

export async function generateTitle(youtubeTitle, transcriptText) {
  const core = stripBrackets(youtubeTitle || '');
  if (!transcriptText || transcriptText.length < 100) return core;

  try {
    const truncated = transcriptText.substring(0, 3000);
    const prompt = [
      '以下のYouTube動画のnote記事用タイトルを1つだけ生成してください。',
      '',
      '## ルール（必須）',
      '- 動画の実際のメインテーマを正確に反映する（最重要）',
      '- 40文字以内',
      '- 誇大表現禁止（「必ず」「絶対」「ヤバい」「神」等）',
      '- 固有名詞（ツール名・サービス名）を1つは入れる',
      '- 読者ベネフィット（「〜の始め方」「マネタイズ法」「自動化」等）を入れる',
      '',
      '## YouTubeタイトル',
      youtubeTitle,
      '',
      '## 文字起こし冒頭',
      truncated,
      '',
      'タイトルのみを出力（説明・引用符・改行は不要）:',
    ].join('\n');

    const response = await getClient().messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 100,
      messages: [{ role: 'user', content: prompt }],
    });
    const title = response.content[0].text.trim().replace(/^[「『""]|[」』""]$/g, '');
    if (title.length >= 5 && title.length <= 60) return title;
  } catch (err) {
    console.warn('[WARN] AIタイトル生成失敗: ' + err.message);
  }
  return core;
}

// ─── 本文 ───

export async function generateArticle({ youtubeTitle, transcriptText, videoId, channelCTA, screenshots }) {
  const parts = [];
  const aiBody = await generateBodyWithAI(youtubeTitle, transcriptText);

  parts.push(aiBody.hook);
  parts.push('');

  for (const sec of aiBody.sections) {
    parts.push(DIVIDER);
    parts.push('■ ' + sec.heading);
    parts.push(sec.body);
  }

  parts.push('');
  parts.push(buildCTA(videoId, channelCTA));

  return buildSectionsFromText(parts.join('\n'), screenshots);
}

async function generateBodyWithAI(displayTitle, transcriptText) {
  if (!transcriptText || transcriptText.length < 100) {
    return {
      hook: '「' + stripBrackets(displayTitle) + '」\n\nこの記事では動画の内容を整理してお伝えします。',
      sections: [{ heading: '詳細', body: '（文字起こしが取得できなかったため、詳細は動画をご確認ください）' }],
    };
  }

  const truncated = transcriptText.substring(0, 15000);

  const prompt = [
    'あなたはnote記事のプロライターです。以下のYouTube動画の文字起こしと、あなたの一般知識をもとに、読者の手が止まらない 本文8000〜11000文字 の長文記事を生成してください。',
    '',
    '## 目標文字数',
    '- hook + 全sections の body 合計で 8000〜11000文字（理想10000文字前後）',
    '- 文字数が足りない場合は背景・理由・具体例・比較・実践のコツ・FAQ などで厚みを出す',
    '- 水増し・繰り返しは禁止。各段落は新しい情報・観点を含めること',
    '',
    '## 厳守ルール',
    '- 文字起こしをそのまま転記しない。必ず再構成して自分の言葉で書く',
    '- 挨拶不要（「こんにちは」等は削除）',
    '- 数字・金額・期間・ツール名は正確に残す',
    '- 箇条書き: 「・」項目、「→」補足、「┗」段下げ',
    '- トーン: 会話的だが情報密度が高い（ですます調）',
    '- 各セクション 1000〜1500文字（20〜40行が目安）',
    '',
    '## 書式禁止事項',
    '- 「#」「>」「---」のmarkdown記法禁止',
    '- 強調は **太字テキスト** のみ使用',
    '- 見出しはJSONの heading フィールドで表現（本文中に「## 」と書かない）',
    '',
    '## 表現の禁止',
    '- 誇大: 「必ず」「絶対」「100%」「保証」「誰でも稼げる」',
    '- 詐欺連想: 「裏技」「バレない」「禁断の」「秘密の方法」',
    '- 過度な煽り: 「ヤバい」「神」「驚愕」「衝撃」',
    '- 代替: 「〜も可能」「〜を目指せる」「話題」「注目」「便利」',
    '',
    '## 記事構成（6〜9セクション必須）',
    '1. なぜ今このテーマが注目されているのか（背景）',
    '2. 紹介するツール／サービスの特徴',
    '3. 具体的な手順（STEP形式）',
    '4. やってみた感想・ポイント・つまずきやすい箇所',
    '5. 応用・他ツールとの比較',
    '6. 始める前にチェックしたい注意点',
    '7. よくある質問',
    '8. まとめ（読者が次に取るべきアクション）',
    '',
    '動画の内容に合わせて順番・名前は調整可。合計6〜9セクション必須。',
    '',
    '## 出力フォーマット（厳密JSON）',
    '{',
    '  "hook": "300〜500文字の冒頭フック（読者の興味を掴む導入＋この記事で何がわかるかの予告）",',
    '  "sections": [',
    '    { "heading": "セクション見出し", "body": "1000〜1500文字の本文" }',
    '  ]',
    '}',
    '',
    '## 動画タイトル',
    displayTitle,
    '',
    '## 文字起こし',
    truncated,
  ].join('\n');

  try {
    const response = await getClient().messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 16000,
      messages: [{ role: 'user', content: prompt }],
    });
    const text = response.content[0].text;
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('JSON not found');
    const parsed = JSON.parse(jsonMatch[0]);
    if (!parsed.hook || !Array.isArray(parsed.sections) || parsed.sections.length === 0) {
      throw new Error('Invalid structure');
    }
    parsed.hook = sanitizeBodyText(parsed.hook);
    for (const sec of parsed.sections) sec.body = sanitizeBodyText(sec.body);
    return parsed;
  } catch (err) {
    console.warn('[WARN] AI記事生成に失敗: ' + err.message);
    return {
      hook: '「' + stripBrackets(displayTitle) + '」\n\nこの動画の内容をまとめました。',
      sections: [{ heading: '動画のポイント', body: transcriptText.substring(0, 1500) }],
    };
  }
}

// ─── CTA ───

function buildCTA(videoId, channelCTA) {
  const lines = [];
  if (videoId) {
    lines.push('動画では実際の画面を見せながら全手順を解説しています👇');
    lines.push('');
    lines.push('▶ 動画はこちら');
    lines.push('https://www.youtube.com/watch?v=' + videoId);
  }
  if (channelCTA) {
    lines.push('');
    lines.push(channelCTA);
  }
  return lines.join('\n');
}

// ─── 整形 ───

function buildSectionsFromText(fullText, screenshots) {
  const sections = [];
  const imagePattern = /\[IMAGE:(\d+)\]/g;
  let lastIndex = 0;
  let match;
  while ((match = imagePattern.exec(fullText)) !== null) {
    const textBefore = fullText.substring(lastIndex, match.index).trim();
    if (textBefore) sections.push({ type: 'text', content: textBefore });
    sections.push({ type: 'image', screenshotIndex: parseInt(match[1]) });
    lastIndex = match.index + match[0].length;
  }
  const remaining = fullText.substring(lastIndex).trim();
  if (remaining) sections.push({ type: 'text', content: remaining });
  return sections;
}

function sanitizeBodyText(text) {
  if (!text) return text;
  return text
    .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '$1')
    .replace(/(?<!\*)\*(?!\*)/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripBrackets(title) {
  return title
    .replace(/【[^】]*】/g, '')
    .replace(/[「」]/g, '')
    .trim();
}
