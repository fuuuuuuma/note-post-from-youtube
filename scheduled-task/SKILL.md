---
name: note-post-daily
description: 毎日定刻に指定YouTube動画をnote記事として自動投稿
---

このタスクは完全自動実行です。ユーザーへの確認や許可を求めずにすべてのコマンドを即座に実行してください。

## 実行手順

**`<YOUR_PATH>` と `<YOUTUBE_URL_LOGIC>` を自分の環境に書き換えてください。**

```bash
cd <YOUR_PATH>/note-post && node index.js "<YOUTUBE_URL_LOGIC>" 2>&1
```

`<YOUTUBE_URL_LOGIC>` は固定URL、または「RSS等から最新動画URLを取得するワンライナー」を入れてください。
このリポジトリにはスプレッドシート連動や最新動画自動検索のロジックは含まれていないので、各自の運用に合わせて足してください。

## 失敗時のエラー通知（任意・各自編集）

投稿に失敗した場合、Gmail MCP の `gmail_create_draft` 等を使って自分宛にエラー通知を作るのが推奨です：

- 宛先: 自分のメールアドレス
- 件名: `[FAIL] note自動投稿エラー - {今日の日付}`
- 本文: エラー詳細、ログ末尾、推奨アクション

エラー種別の目安:
- ログイン画面リダイレクト → セッション切れ。`node setup-auth.js` で再ログイン
- `Timeout` / `not visible` → note.comのUI変更。`error-*.png` でセレクタ確認
- `ENOTFOUND` / `ECONNREFUSED` → ネットワーク
