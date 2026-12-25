# Schulte Chain 專案開發規則

- 本專案為獨立 Git 儲存庫（分支 `main`），資料夾、儲存庫與 Pages 路徑一致為 `schulte-chain`。
- 本專案為「純靜態零外部依賴」Web App，遵守 `../webapp-kit/AGENTS.md`、`../webapp-kit/docs/TASTE.md`、`../webapp-kit/design.md` 與 `../webapp-kit/publishing.md`。
- 通用協作、兩次確認、鎖與知識庫規範以 `../webapp-kit` 為準；無法存取共用庫時參考 `docs/WEBAPP-RULES.md`。

## 專案特化與已確認取捨

- **核心定位**：雙模式視覺搜尋與專注刷紀錄工具（經典舒爾特方格 `3×3 / 4×4 / 5×5` ＋ 無限數字接龍 `4×4 · 60s`）。
- **Beta 標記**：`v001 · Beta` 顯示於頁首純文字版號列（`version.js` 維持嚴格 `const RELEASE = 'v001';` 以相容自動化工具）。
- **R053 分享配置**：兼顧極簡主畫面與高動機分享——工具分享按鈕放「？」說明頁頂端（`#shareTool`），成績分享按鈕放結算覆蓋卡（`#shareResult`），主盤面維持 80/20 純粹。
- **離線白名單例外**：`tools/verify.mjs` 與 `tools/history.mjs` 僅額外放行精確的 `https://peterkuo.github.io/webApps/`（`#otherApps`，符合 R042）與 `https://peterkuo.github.io/webApps/feedback/?...`（`#feedback`），其餘外部 `href`/`src` 仍一律禁止。
- **無聲音訊防休眠（R020）**：所有 Web Audio 僅於開啟音效且使用者點擊瞬間觸發短音，切背景立即 `suspend()`，絕不使用無聲循環。
- **儲存鍵與隔離**：`schulte-chain.data`（含 `schemaVersion: 1`，每模式最多保留 50 筆）與 `schulte-chain.language`；一律直接呼叫 `localStorage.getItem/setItem/removeItem` 並包在 `try/catch`，以相容 `tools/history.mjs` 自動改寫隔離鍵。

## 常用指令

```sh
node tools/icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/prepare-preview.mjs
node tools/preview.mjs
node tools/smoke.mjs
```
