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

## 仕組み

| ファイル | 役割 |
|---|---|
| `harness/server.js` | `scripts/build-lp-demo.js` の `buildLpDemo()` で、デモデータ入りの side panel を `.e2e-build/` にビルドして配信する。`chrome.*` は `scripts/lp-demo/chrome-shim.js`（メモリ上のストレージ、Google 未接続、リンクは開かない） |
| `fixtures.js` | `openPanel({ lang, theme, scenario, now, demoTime })` を足した `test`。日付は 2026-10-14（水）に固定し、ページで JavaScript エラーが出たらテストを失敗にする。ほかに `setDemoTime()`・`fieldValue()`・`shownText()`・`countChanges()` |
| `*.spec.js` | テスト本体。Jest の `testMatch`（`*.test.js`）とは名前で分けている |
| `../../playwright.config.js` | 384×800（Chrome のサイドパネルの既定幅）、テスト用サーバーの起動 |

## 書き方のめやす

- 要素は ID か、見えている文言（`hasText`）で選ぶ。デモの予定名は `src/lib/demo-data.js`。
- 時間を進めるときは `page.clock`（`fastForward` / `runFor`）を使い、`waitForTimeout` は使わない。
- タイムラインの「いま」はデモの時刻（`demoTime`、既定 12:00）。動かすときは `setDemoTime(page, '13:50')` のあと `page.clock.fastForward('01:00')` で毎分の更新を走らせる。
- 時刻欄・日付欄の `value` は "HH:MM" / "YYYY-MM-DD" だが、Playwright の `toHaveValue()` は見えている文字（"9:30 PM"）を読む。`value` は `fieldValue()`、見えている文字は `shownText()` で確かめる。
- 予定ダイアログは開いて 100ms 後にタイトル欄へフォーカスを移す。欄を操作する前に `await expect(page.locator('#eventTitle')).toBeFocused()` で待つ（待たないとポップアップがすぐ閉じる）。
- `aria-disabled` の要素は Playwright が自分からはクリックしない。押せないことを確かめるときは `click({ force: true })`。
- 拡張機能そのもの（service worker・通知・OAuth）はこの仕組みでは動かない。それは Jest か、`scripts/screenshots/` のように拡張を読み込む方法で。
