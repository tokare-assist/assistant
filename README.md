# 東カレアシスタント

東カレ(東カレデート)のウェブ版に、AI の返信・自動いいね・成績ページなどを足すツールです。
iPhone(Safari)での利用をおすすめします。動かすのはクラウド(GitHub・Cloudflare)なので、パソコンの電源は不要です。

**画面つきの導入マニュアル: [toukare-bot.toukare-assist.workers.dev/lic/manual](https://toukare-bot.toukare-assist.workers.dev/lic/manual)**(わからないところは右下の「💬 わからない所を質問」で AI に聞けます)
(このページより詳しく、入力欄つきで迷わず進められます)

## できること

| 画面 | 機能 |
|---|---|
| メッセージ一覧 | AI オン・オフ / ⚙️ アシスタント(設定・自動返信の記録・ナレッジ・成績) |
| トーク | ✨ 返信案(あなたの文体・相手のプロフィール・空いている日から作成)/ 🤖 AI オンの相手には自動で返信 / 📝 付箋(「📝 AIに指示」かメッセージ長押しで「ここで誘うべし」などをAIに指示。その子だけに効く)/ ⚡ 今すぐ送る(待ち時間を飛ばしてその場で自動返信) |
| 探す | ❤️ 自動いいね / 💬 メッセージ一覧へ一発で |
| 自動 | 新しいマッチへの1通目、返事が止まった人への追いメッセージ(AI オンの相手だけ。アポが決まった相手には送らない) |
| 探す | ❤️ 自動いいね(条件・除外ワード・AI 相性・メッセージ付き)。「☁️ クラウドで今すぐスタート」なら画面を閉じてもクラウドが続ける |
| いいね(相手から)・足あと | 💌 いいね返し / 👣 足あと返し |

自動返信は、あなたの東カレのプロフィールに「メッセージは AI に手伝ってもらっています」のような一文がある場合だけ動きます。

## 導入(約20分)

### 0. お試しのキーを受け取る(月額 5,000円・銀行振込)

[お申し込みページ](https://toukare-bot.toukare-assist.workers.dev/lic/apply) で名前とメールを入れると、**3日間無料のライセンスキー** がその場で画面に出ます。
続ける場合は月額 5,000円をお振込みください(振込先は申し込みページと、期限が近づくと東カレの画面に出るお知らせにあります)。お知らせの「振り込みました」を押すと、入金の確認後に1か月延び、メールでお知らせが届きます。お試しは東カレのアカウントごとに1回です。

### 1. 2つのキーを用意する

| 名前 | 取り方 |
|---|---|
| Claude の API キー | [platform.claude.com](https://platform.claude.com/settings/keys) →「キーを作成」(クレジットのチャージが必要) |
| Cloudflare のトークン | [dash.cloudflare.com](https://dash.cloudflare.com/sign-up) に無料登録 → [設定入りのトークン作成画面](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_kv_storage%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22workers_routes%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22memberships%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22user_details%22%2C%22type%22%3A%22read%22%7D%5D&accountId=%2A&zoneId=all&name=%E6%9D%B1%E3%82%AB%E3%83%AC%E3%82%A2%E3%82%B7%E3%82%B9%E3%82%BF%E3%83%B3%E3%83%88) を開き、何も変えずに「Continue to summary」→「Create Token」 |

### 2. GitHub に自分用のコピーを作る

このページ右上の **Use this template** → **Create a new repository** → **Private** を選んで作成。

### 3. 設定を1つだけ登録する

作ったリポジトリの **Settings → Secrets and variables → Actions → New repository secret**

- Name: `CONFIG`
- Secret: 下の形で貼る(マニュアルの入力欄を使うと自動で組み上がります)

```
TOUKARE_EMAIL=東カレに登録しているメールアドレス
ANTHROPIC_API_KEY=sk-ant-...
CLOUDFLARE_API_TOKEN=...
LICENSE_KEY=TK-XXXX-XXXX-XXXX
GOOGLE_CALENDAR_ICS=(なくてもOK)Googleカレンダーの「iCal 形式の非公開アドレス」
```

### 4. セットアップを押す

**Actions** タブ →(初回は緑のボタンで有効化)→ 左の **セットアップ** → **Run workflow** → 緑の **Run workflow**。
3分ほどで終わり、結果画面に **「導入ページを開く」** が出ます。

### 5. スマホに入れる

導入ページを **iPhone の Safari** で開くと、手順が出ます(パソコンで開いた場合は QR コードを読み取ってください)。

1. 無料アプリ「Userscripts」を入れる
2. 設定 → アプリ → Safari → 機能拡張 → Userscripts をオン、「その他のWebサイト」を **許可**
3. 導入ページの **インストール用ページを開く** → アドレスバーの「ぁあ」(iPad はパズルのマーク)→ Userscripts → Install
4. Safari で東カレを開いてログイン。上に出る「AIの準備」で **コードを送ってもらう** → メールに届いた数字を入れる
5. 「学習中 ◯%」の画面になり、過去のトークから書き方を覚えます(約5〜10分)。未読のトークは開きません

Android(Firefox + Tampermonkey)・パソコン(Chrome / Edge / Firefox + Tampermonkey)でも動きます。手順は導入ページに出ます。
アップデートは、東カレの画面に出るバナーの **アップデートする** を押すだけです。

---

## よくある質問

- **料金は？** 月額 5,000円(銀行振込)。最初の3日間は無料です。ほかに Claude の API 代がかかります。GitHub・Cloudflare は無料枠で動きます。
- **継続するには？** 期限が近づくと東カレの画面に振込先が出ます。振り込んで「振り込みました」を押すと、入金の確認後に1か月延びます。毎月の継続は、ネットバンクの「定額自動振込」が便利です。
- **何も表示されない** → 東カレのページを再読み込み。iPhone は Userscripts の「その他のWebサイト」が「許可」になっているか確認。
- **iPad でアプリのダウンロード案内しか出ない** → アドレスバーのパズルのマーク →「モバイル用Webサイトを表示」。
- **セットアップが赤くなった** → 失敗したステップを開くと、何が足りないか日本語で出ます。CONFIG を直して、もう一度 Run workflow。
- **リンクをなくした** → もう一度「セットアップ」を実行すると、結果画面に同じリンクが出ます。
- **LINE でも使いたい**(任意): CONFIG に `LINE_CHANNEL_SECRET=` と `LINE_CHANNEL_TOKEN=` を足してセットアップし直すと、結果画面に出る Webhook URL を LINE Developers に登録できます。

## 注意

- 自動操作は東カレの利用規約に触れる可能性があり、**アカウント停止のリスク**があります。自動いいねは少ない人数から試してください。
- 自動で送るのは、あなたが AI オンにした相手だけです。それ以外は返信案を出すだけで、送信はあなたが押します。
- 東カレデート(東京カレンダー株式会社)の公式ツールではありません。
- 導入ページのリンクはあなた専用です。他の人に渡さないでください。
