# note-post-from-youtube

YouTube動画のURLを渡すと、Claude Sonnet 4.6 が文字起こし＋一般知識をもとに **note記事を自動生成 → note.com に投稿** するbot。

> 元はAI収益化ラボ（@ai-monetize）の運用bot。スプレッドシート連動・台本(Google Docs)読み込み・LINE誘導の機能は削除し、**YouTube URL 1本だけで動くシンプル版**に整理してあります。受け取った人は自分の運用に合わせて prompt や CTA をカスタマイズしてください。

---

## 使い方（最短）

```bash
# 1) clone & install
git clone https://github.com/<owner>/<repo>.git note-post
cd note-post
npm install

# 2) 認証情報を入れる
cp .env.example .env
# .env を編集：NOTE_EMAIL / NOTE_PASSWORD / ANTHROPIC_API_KEY

# 3) note.com に初回ログイン（Playwright user data dir に保存）
node setup-auth.js

# 4) 投稿（公開）
node index.js "https://www.youtube.com/watch?v=XXXXXXXXXXX"

# またはドライラン（記事生成だけ、投稿しない）
node index.js "https://youtu.be/XXXXXXXXXXX" --dry-run

# または下書き保存だけ
node index.js "https://youtu.be/XXXXXXXXXXX" --draft
```

---

## ClaudeCodeに導入してもらう場合

このREADMEごとClaudeCodeに渡して以下のように依頼すれば、おおよそ自動でセットアップできます：

> このリポジトリを `~/projects/note-post/` にcloneして、`npm install`、`.env` を作成して中身を質問しながら埋めて、`node setup-auth.js` でnote.comにログインまで終わらせて。最後に `--dry-run` で動作確認して。

---

## 必要なもの

| 項目 | 用途 | 入手 |
|---|---|---|
| Node.js 18+ | 実行 | [nodejs.org](https://nodejs.org) |
| yt-dlp | YouTube文字起こし＆フレーム取得 | `brew install yt-dlp` |
| ffmpeg | 動画フレーム抽出 | `brew install ffmpeg` |
| note.com アカウント | 投稿先 | [note.com](https://note.com) |
| Anthropic API キー | 記事生成（Claude Sonnet 4.6 使用、1記事 数十円程度） | [console.anthropic.com](https://console.anthropic.com) |

---

## 仕組み

```
YouTube URL
   ↓
[1] videoId 抽出 + oEmbed で動画タイトル取得（APIキー不要）
   ↓
[2] yt-dlp で文字起こし(VTT)を取得（日本語→英語フォールバック）
   ↓
[3] サムネイル画像をダウンロード（note記事のアイキャッチ用）
   ↓
[4] yt-dlp + ffmpeg で動画フレームを数枚抽出（記事内画像用）
   ↓
[5] Claude Sonnet 4.6 に文字起こしを渡して 8000〜11000文字の記事を生成
       - hook（冒頭フック 300〜500文字）
       - 6〜9セクション（各 1000〜1500文字）
       - 強調はnoteの太字機能に変換
   ↓
[6] Playwright で note.com にログインして投稿
       - サムネイル設定 → タイトル → 本文 → ハッシュタグ → 公開
```

---

## ファイル構成

```
note-post/
├── index.js                  # CLIエントリ
├── lib/
│   ├── youtube.js            # videoId抽出, oEmbed, yt-dlp, ffmpeg
│   ├── article-generator.js  # Claude で記事生成
│   └── note-poster.js        # Playwright で note.com 投稿
├── setup-auth.js             # 初回ログイン（user data dir 保存）
├── config.json               # スクリーンショット枚数, チャンネルCTA
├── .env.example              # → .env にコピー
└── scheduled-task/SKILL.md   # Claude Code scheduled-tasks 用テンプレ（任意）
```

---

## カスタマイズしたい箇所

受け取った人が自分用に編集する想定の主な箇所：

| 場所 | 何を変えるか |
|---|---|
| `lib/article-generator.js` の `generateBodyWithAI` 内のプロンプト | 記事のトーン・構成・禁止表現 |
| `lib/article-generator.js` の `buildCTA` | 末尾CTA（自分のチャンネル誘導） |
| `config.json` の `channelCTA` | 本文末尾に追加する固定文言（例: 「YouTubeチャンネル登録もよろしくお願いします」） |
| `index.js` の `generateHashtags` | ハッシュタグ生成ロジック |

プロンプトは「AI収益化ラボ向けの長文記事ガイドライン」が残っているので、自分のジャンルに合わせて書き換えるとより自然な記事になります。

---

## 毎日自動投稿したい場合

`scheduled-task/SKILL.md` を `~/.claude/scheduled-tasks/note-post-daily/SKILL.md` にコピーし、中の絶対パスと対象YouTube URLの取得ロジックを自分の環境に合わせて編集。
そのあとClaudeCode上で `mcp__scheduled-tasks__create_scheduled_task` を使って登録する。

ただしこの簡易版には「どの動画を対象にするか」のロジックは含まれていません（元のbotではスプレッドシート連動でしたが削除済み）。
- A. 手元で `node index.js <URL>` を毎日叩く
- B. RSS や YouTube Data API で「最新動画のURLを取得 → 渡す」ロジックを自分で書き足す

のどちらかになります。

---

## 注意

- 記事1本あたり Anthropic API のコストがかかります（Claude Sonnet 4.6, max_tokens 16000）。月に数十円〜数百円程度が目安。
- note.com のUIが変わるとセレクタが壊れることがあります（`lib/note-poster.js`）。その場合は `error-*.png` のスクショで状況確認 → セレクタ調整。
- ログインセッションは `.chrome-profile-note/` に保存されます（gitignore済み）。切れた時は `node setup-auth.js` で再ログイン。
- 記事中の禁止表現（誇大・煽り・詐欺連想）はTikTokガイドライン準拠で設定済み。プラットフォームに合わせて調整してください。

---

## ライセンス

個人利用・改変自由。
