# note-post-from-youtube

YouTube動画URLを引数で受け取り、Claudeに記事を書かせて note.com に投稿するbot。

## パイプライン

1. URLから videoId 抽出 → oEmbed でタイトル取得
2. yt-dlp で字幕(VTT)取得 → プレーンテキスト化
3. サムネ画像ダウンロード（note記事のアイキャッチ用）
4. yt-dlp + ffmpeg で動画フレームを数枚抽出（記事内画像用）
5. Claude Sonnet 4.6 で本文生成（8000〜11000文字目標、6〜9セクション）
6. Playwright で note.com に投稿

## 実行

```bash
node index.js <YouTube URL>           # 公開投稿
node index.js <YouTube URL> --draft   # 下書き保存
node index.js <YouTube URL> --dry-run # 記事生成のみ（投稿しない）
```

## 記事仕様

- 8000〜11000文字（理想 10000文字前後）
- 6〜9セクション構成（背景 / ツール紹介 / STEP手順 / 感想 / 比較 / 注意点 / FAQ / まとめ）
- 各セクション 1000〜1500文字
- 禁止表現: 「必ず」「絶対」「100%」「裏技」「神」「衝撃」等

## カスタマイズポイント

- `lib/article-generator.js` の `generateBodyWithAI` のプロンプト → 記事のトーン
- `lib/article-generator.js` の `buildCTA` → 末尾CTA
- `config.json` の `channelCTA` → 末尾に追加する固定文言
- `index.js` の `generateHashtags` → ハッシュタグ

## 認証

- `.env` に `NOTE_EMAIL`, `NOTE_PASSWORD`, `ANTHROPIC_API_KEY`
- `.chrome-profile-note/` に Playwright userDataDir
- セッション切れ時: `node setup-auth.js`

## エラー時

- 字幕取得失敗 → 記事品質が下がるが続行（一般知識のみで生成）
- 投稿失敗 → `error-*.png` にスクショ保存。UI変更ならセレクタ調整。
