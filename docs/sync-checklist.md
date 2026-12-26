# 変更したら一緒に直す場所(直し忘れ防止)

機能・料金・手順を変えたら、下を全部見直す。

| 場所 | 何が書いてあるか |
|---|---|
| ツール本体(worker/src・bot) | 画面の文言、期限切れのお知らせ(lic.js の noticeScript) |
| お客さん用ひな形(tokare-assist/assistant) | 同じファイルをコピー、version.js を上げる |
| 申し込みページ(/lic/apply) | 料金・お試し・続け方・マニュアルへのリンク |
| 特商法の表記(/lic/law) | 支払方法・提供時期・返品・動作環境 |
| 導入マニュアル(artifact + docs/manual.html → /lic/manual) | 手順・時間・画像 |
| 導入ページ(worker/src/install.js) | スマホでの手順 |
| README(ひな形の GitHub ページ) | できること・導入・よくある質問 |
| note の紹介記事(美容ラボ) | 実績・できること・料金・お試し・注意 |
| つまずきメモ(docs/onboarding-friction.md) | 実機で試してつまずいた所 |
