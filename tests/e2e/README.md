# UI テスト（Playwright Test）

ロジックは Jest（`tests/**/*.test.js`、`npm test`）、画面の振る舞いはここ（`tests/e2e/*.spec.js`）で確かめる。
jsdom を使わないのは、パネルが popover・`ResizeObserver`・レイアウト計算に頼っていて、本物のブラウザでないと確かめられないため。

## 動かし方

```bash
npx playwright install chromium   # 初回のみ（Chromium が無い環境）
npm run test:e2e                  # src/ からテスト用ページをビルドして全件実行
E2E_SKIP_BUILD=1 npm run test:e2e # src/ を変えていないときは前回のビルドを使う
npm run test:e2e -- -g "Escape"   # 名前で絞り込み
npm run test:e2e -- --headed      # ブラウザを表示して実行
```

## CI

GitHub Actions の `CI` ワークフローの `e2e` ジョブが、プルリクエストと main への push のたびに全件を実行する（CI では失敗したテストを1回だけやり直し、そのときのトレースを残す）。失敗したときは、ジョブの成果物 `playwright-report`（HTML レポートとトレース）を開く。タグのリリースは `test` と `e2e` の両方が通ってから。

## 仕組み

| ファイル | 役割 |
|---|---|
| `harness/server.js` | `scripts/build-lp-demo.js` の `buildLpDemo()` で、デモデータ入りの side panel（`/`）、デモデータなしの side panel（`/google/`）、設定ページ（`/options/`）を `.e2e-build/` にビルドして配信する。`chrome.*` は `scripts/lp-demo/chrome-shim.js`（メモリ上のストレージ、Google 未接続、リンクは開かない） |
| `harness/google-shim.js` | `/google/` のページと `/options/`（設定ページ）（デモデータなしのビルド）で、Google アカウントにつないだ service worker の代わりに答える。カレンダーと予定はテストが渡し、作成・編集・削除・出欠はシムの中の予定を書き換え、送られたメッセージは `window.__e2eGoogleRequests` に残る |
| `layout-check.js` | はみ出し検査（`findLayoutProblems()` / `expectNoLayoutProblems()`）。`layout.spec.js` と `settings.spec.js` が使う |
| `google-data.js` | `/google/` のページの既定のアカウント（自分のカレンダー・書き込めるカレンダー・読むだけのカレンダーと、編集できる予定・招待された予定・読むだけの予定） |
| `fixtures.js` | `openPanel({ lang, theme, scenario, now, demoTime })` を足した `test`。日付は 2026-10-14（水）に固定し、ページで JavaScript エラーが出たらテストを失敗にする。Google につないだパネルは `openGooglePanel({ lang, account, selectedCalendars, fail })`、設定ページは `openSettings({ lang, theme, account, fail })`、送られたメッセージは `googleRequests(page, action)`。ほかに `setDemoTime()`・`fieldValue()`・`shownText()`・`countChanges()` |
| `*.spec.js` | テスト本体。Jest の `testMatch`（`*.test.js`）とは名前で分けている |
| `../../playwright.config.js` | 384×800（Chrome のサイドパネルの既定幅）、テスト用サーバーの起動 |

## 書き方のめやす

- 要素は ID か、見えている文言（`hasText`）で選ぶ。デモの予定名は `src/lib/demo-data.js`。
- 時間を進めるときは `page.clock`（`fastForward` / `runFor`）を使い、`waitForTimeout` は使わない。
- タイムラインの「いま」はデモの時刻（`demoTime`、既定 12:00）。動かすときは `setDemoTime(page, '13:50')` のあと `page.clock.fastForward('01:00')` で毎分の更新を走らせる。
- 時刻欄・日付欄の `value` は "HH:MM" / "YYYY-MM-DD" だが、Playwright の `toHaveValue()` は見えている文字（"9:30 PM"）を読む。`value` は `fieldValue()`、見えている文字は `shownText()` で確かめる。
- 予定ダイアログと Google 予定の編集フォームは、開いて 100ms 後にタイトル欄へフォーカスを移す。欄を操作する前に `await expect(page.locator('#eventTitle')).toBeFocused()` で待つ（待たないとポップアップがすぐ閉じる）。
- `aria-disabled` の要素は Playwright が自分からはクリックしない。押せないことを確かめるときは `click({ force: true })`。
- ローカル予定を保存して確かめるテストは `/google/` のページで書く（デモのページは保存した予定ではなくデモの予定を出す）。
- はみ出し検査は `layout-check.js`。新しいダイアログの状態は `layout.spec.js` に、設定ページは `settings.spec.js` に1本足す。
- 設定ページの `window.confirm()` は `page.once('dialog', (d) => d.accept())` で答える。
- パネルは開くときに予定を描き直すことがある。`openPanel()` / `openGooglePanel()` は描き直しが 0.5 秒止まるまで待ってから返すので、その後すぐクリックしてよい。
- 拡張機能そのもの（service worker・通知・OAuth）はこの仕組みでは動かない。それは Jest か、`scripts/screenshots/` のように拡張を読み込む方法で。
