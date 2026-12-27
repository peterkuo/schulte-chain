# 專案交接

## 目標與使用情境
- 舒爾特方格與無限接龍（`schulte-chain`）：手機單手與桌機皆順手的視覺搜尋與專注刷紀錄工具。
- 雙核心模式：(1) 經典舒爾特方格（`3×3` / `4×4` / `5×5`，點 `1` 即時毫秒計時，含 PB 歷史曲線）；(2) 無限數字接龍（`4×4` 盤面點 `1` 原位立刻補 `17`、點 `2` 補 `18`…`60` 秒挑戰最高號數）。
- 裝置優先級：全裝置工具（行動裝置單手大拇指優先，並支援桌機滑鼠與鍵盤 `R` / `Enter` / `Space` / `?` / `Ctrl+S`）。

## 使用者已確認的偏好、專案例外及原因
- 使用者明確授權本窗口一次完成實作、自動化驗收、本機 Git 提交、GitHub 建倉推送與啟用 Pages（`v001 · Beta`）、投遞公開目錄佇列、收尾並 archive 對話。
- R053 分享配置：主頁遊戲區保持純粹無額外分享鈕；工具分享置於「？」頂端，成績分享置於結算卡。
- 離線白名單：`tools/verify.mjs` 與 `tools/history.mjs` 精確放行 `#otherApps` 與 `#feedback`。

## 檔案分工、資料保存、版本與快取機制
- `index.html` / `style.css` / `app.js` / `locales.js`：主介面、無印低彩度等寬樣式、雙模式狀態機與 SVG PB 曲線、18 語系翻譯。
- `version.js`：`const RELEASE = 'v002';`（頁首附加 `· Beta by TaiOne` 純文字）。
- `site.js` / `sw.js` / `download.js` / `versions.js`：手動／瀏覽器雙模式快取隔離、GoatCounter 正式站單次計數、離線單檔下載、歷史版本查詢。
- 資料保存：`schulte-chain.data`（`schemaVersion: 1`，每模式上限 50 筆）與 `schulte-chain.language`。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產出 `offline.html`（無外部 CDN、內含完整 MIT 授權與 `version.js`）。
- 圖示由 `node tools/icons.mjs` 以 Node 內建 `zlib` 自繪（深松綠 3×3 舒爾特方格幾何意象），無第三方素材。

## 本次更新的通用偏好與範本同步狀態
- 已對齊 `webapp-kit` 的 `TASTE.md`、`design.md`、`publishing.md`、`languages.md`、`legal.md` 與 `R042` / `R053`。
- 註：`webapp-kit/template` 尚未內建 `#otherApps` 連結，本專案已補上並同步更新專案內 `verify.mjs` 與 `history.mjs` 精確白名單（建議送共通規範評估是否回補範本）。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- Local 測試清單（`webapp-kit/webApps.html`）：已登記並刷新 `schulte-chain`（「舒爾特方格與無限接龍」）。
- GitHub 公開目錄（`webApps`）：已透過 `publish-app.mjs schulte-chain --publish --queue` 原子投遞至 `directory_queue`（`id=22`、`version=v001`、`status=pending`、`url=https://peterkuo.github.io/schulte-chain/`），待 `webApps` 專屬窗口批次 `flush`。

## 本機預覽、測試、建置及發布指令
- `node tools/icons.mjs`
- `node tools/offline.mjs`
- `node --test tools/verify.mjs`
- `node tools/preview.mjs`
- `node tools/smoke.mjs`

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 儲存庫：`peterkuo/schulte-chain`（公開，分支 `main`，Pages 來源 `main` 根目錄，已啟用 HTTPS 強制導向）
- 正式網址：`https://peterkuo.github.io/schulte-chain/`
- 首發提交：`c8150cf2e90a9883e884ce4d99dd0d0d6b89f327`（CI `Verify Web App` 與 `pages-build-deployment` 皆為 `completed / success`，deployment `8840495562` 狀態 `success`）

## 如何查核線上版本與本機待發布內容
- 正式站檢查 `https://peterkuo.github.io/schulte-chain/version.js` 與頁首 `v002 · Beta by TaiOne`。
- 註：本次發布當下，本機網路連線 `peterkuo.github.io`（`202.39.62.156:443`）逾時（連同 `webApps` 亦同），故僅以 GitHub Pages API / deployment status 與 CI 結果確認部署成功，尚未自本機完成 HTTP GET 內容複核；請於可連通 `github.io` 之裝置或網路補驗。

## 統計、搜尋驗證及索引狀態
- GoatCounter 端點 `https://taione.goatcounter.com/count`（僅正式站 `https://peterkuo.github.io/schulte-chain/` 線上觸發）。
- Google Search Console：尚未設定（需另案確認）。

## 已測項目與結果、實機待測項目
- **v002 修繕摘要（依 `docs/REVIEW.md` Top 3 與關鍵 Bug）**：
  1. 結算防誤觸與去重：`finishRun()` 進入 `resultSheet` 後對 `#playAgain`、`#shareResult` 與鍵盤 `Enter`/`Space` 加上 `500ms` 冷卻鎖定，並在結算顯示時隱藏 `.board-footer` 重複的 `#restart`。
  2. 數據誠實度與圖表修復：經典模式 `#hudBest`、`#statBest`、`#statAvg5`、`#statLast` 與圖表軸統一顯示三位小數毫秒（`formatMs(v) + 's'`）；修正 `renderStats()` 在超過 30 局時先掃描歷史基底 PB 並將歷史 `best` 納入 Y 軸範圍，避免誤標金色 PB 或隱藏虛線；圖表圓點區分「0 失誤純淨局（實心）」與「含失誤局（空心）」；`switchMode()`/`switchSize()` 時清空並隱藏 `#undoClear`；`.tile.is-error` 補上 `opacity: 1`。
  3. 分享深連結、Seed 同盤挑戰與介面微調：`toolShareUrl()` / `handleShareResult()` 帶上 `#mode`/`#size` 與 4 碼確定性洗牌 `&seed=...`（Mulberry32），`applyHashParams()` 支援同盤面重現；`#toast` 升級 Top Layer `popover="manual"`（R098）；`#shareTool` 降為次要按鈕；`.segmented button` 與窄螢幕 `.segmented-size button` 全達 `44×44px`（R100）且收斂 `--top-gap`。
- `node --test tools/verify.mjs`：**19/19 PASS**（含 18 語系完整度、`offline.html` 單檔白名單與 MIT 授權、`sw.js` 隔離快取、GoatCounter 隱私隔離、歷史封存檢核、孤兒控件檢查）。
- `node ../webapp-kit/tools/stability-lint.mjs schulte-chain`：**PASS（0 error, 0 warn）**。
- `node ../webapp-kit/tools/stability-smoke.mjs schulte-chain`：**PASS（5/5 gates）**。
- `node tools/smoke.mjs`：**PASS**（桌面 `1280×800`、經典 `3×3` 完局與 500ms 冷卻／三位毫秒／`#restart` 隱藏／重整還原 PB、>30 局圖表 PB 不錯標、切尺寸清 Undo、同種子 `#mode=classic&size=3&seed=A7K2` 盤面重現、無限接龍 `1→17 / 2→18` 原位補號、手機 `390×844` 無溢位且 `4×4` 格高 `81×81` / 盤底 `573px` / 分段鈕 `>=44px`、`zh-TW` / `de` / `ar` RTL、損毀 `localStorage` 自癒、`file://` 實開 `offline.html`、0 console/page error）。
- 實機待測：iPhone Safari / Android Chrome 主畫面安裝、震動回饋與實際單手握持舒適度。

## 已知限制與下一步
- 鎖屏或切換背景會暫停瀏覽器繪製與計時幀更新；無限接龍切回前景時會以 `performance.now()` 立即追上並結束逾期回合。
- 轉正（移除 `Beta` 標記）前建議經作者實機試玩微調動畫手感與字級比例。

- 2026-12-27 (v003): 依 R105/R154 補齊 `[hidden] { display: none !important; }` / `#toast:not(:popover-open):not(.show)` 防護，`stability-lint` 0 錯誤與 `stability-smoke` 8/8 通過。
