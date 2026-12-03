# グラトリ コマ送り

スノーボードのグラトリ練習用に、iPhone で動画を1コマずつ見るための Web アプリ。

**アプリ：https://ryomkj-tech.github.io/gratri-player/**

## iPhone のホーム画面に追加する

1. 上のリンクを **Safari** で開く
2. 下の共有ボタン（□に↑）→「ホーム画面に追加」
3. ホーム画面の「コマ送り」アイコンから起動すると、ブラウザのバーなしの全画面になる

一度開けば電波がなくても起動します。動画は端末の中だけで扱い、どこにも送信しません。

> iPhone では、Safari で開いたときとホーム画面のアイコンから開いたときで保存場所が別になります。ライブラリはホーム画面のアイコンから使ってください。

## 使い方

- 左上の ＋：動画を選ぶ（何本かまとめて選べる）。選んだ動画はそのまま再生され、ライブラリにも保存される（画面収録はお手本、カメラの動画は自分として自動で分ける）
- 右上のタグ：今の動画にトリック名を付ける・お手本／自分を切り替える。新しい名前はコレクションに入る
- 左上の ▦：ライブラリ
  - コレクション：練習したい技の一覧。技を開くとお手本と自分の動画、メモ。〇にチェックでできる技へ
  - できる技：できるようになった技のメモ。＋ で名前だけでも追加できる
  - 動画：保存した動画すべて。「…」か長押しで名前・お気に入り・削除（右へスワイプ）
- 区間（IN / OUT）・左右反転・見ていたコマは動画ごとに覚えていて、次に開いたときや再起動したときに戻る
- 映像を左右になぞる：コマ送り（右へ＝進む）
- ◀ ▶：タップで1コマ、長押しで連続コマ送り
- IN / OUT：技の前後で押すと、シークバーがその区間だけに拡大される。「区間 ✕」で解除
- ▶：区間内をくり返し再生
- 映像をタップ：操作ボタンを隠す／戻す
- 右上：左右反転、設定（長押しの速さ・再生の速さ・なぞる細かさ）

仕様と今後の予定は [docs/spec.md](docs/spec.md)。

## フォルダ

| パス | 中身 |
|---|---|
| `index.html` | 画面の部品 |
| `css/app.css` | 見た目 |
| `js/app.js` | プレーヤー（コマ送り・区間・再生）、取り込みと再開 |
| `js/library.js` | ライブラリ画面（タブ・動画一覧）と動画の編集シート |
| `js/tricks.js` | コレクション・できる技の一覧と技のページ |
| `js/db.js` | 端末内への保存（IndexedDB） |
| `js/ui.js` | トースト・ボトムシート・スワイプ確認などの共通部品 |
| `manifest.webmanifest`, `icons/` | ホーム画面に追加したときの名前とアイコン |
| `sw.js` | オフライン対応（Service Worker） |
| `media/` | 最初に表示するサンプル映像（オーリー360の簡易アニメ、左上にコマ番号入り） |
| `tools/` | サンプル映像とアイコンを作るスクリプト |
| `tests/` | ブラウザでの動作確認と、表示コマが正しいかの照合 |

## 開発メモ

- 動作確認：`./tests/run.sh`（公開版を確かめるときは `./tests/run.sh https://ryomkj-tech.github.io/gratri-player/`）。python3（Pillow・numpy）、Node と Playwright、H.264 か VP9 を再生できる Chromium が必要。
- `main` に push すると GitHub Pages に反映される。
- `icons/` や `media/` を変えたり、ファイルを増やしたりしたときは `sw.js` の `VERSION` を上げる（古いキャッシュを捨てるため）。HTML・JS・CSS はネットにつながっていれば毎回取り直すので不要。
- ライブラリ画面のスクリーンショットを撮る：`SHOTS=/tmp/shots ./tests/run.sh`
- サンプル映像の作り直し：

```sh
python3 tools/gen_sample.py /tmp/frames
ffmpeg -framerate 60 -i /tmp/frames/f%03d.png -c:v libx264 -preset slow -crf 22 -pix_fmt yuv420p -g 60 -movflags +faststart media/sample.mp4
ffmpeg -framerate 60 -i /tmp/frames/f%03d.png -c:v libvpx-vp9 -crf 34 -b:v 0 -g 60 -pix_fmt yuv420p media/sample.webm
```

- アイコンの作り直し：`python3 tools/make_icons.py .`
