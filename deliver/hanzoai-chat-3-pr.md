# PR 草稿：hanzoai/chat #3 — Playwright smoke tests

Closes #3

## What
新增 Playwright 端到端冒烟测试（4 条）：
1. 应用挂载并显示输入框
2. 刷新后应用仍可用（历史持久化路径）
3. 在输入框输入并回车，不产生 pageerror
4. mock `POST /v1/chat/completions` 返回 SSE 流，断言流式回复渲染

新增 `playwright.config.ts`（`vite preview --host 127.0.0.1 --port 4173` 作 webServer + chromium 项目）。

## 本地实测
- `pnpm install` ✅
- `pnpm run typecheck` ✅
- `VITE_HANZO_API=http://127.0.0.1:1234 pnpm build` ✅ (vite 18.3s)
- `playwright test` → **4 passed** (10–14s)

## Commits
- 6dee94a test(e2e): add Playwright smoke tests for SPA mount, composer and reload persistence
- 1cd20c9 test(e2e): assert composer typing throws no page errors
- 2e3cf76 test(e2e): mock /v1/chat/completions and assert streamed reply renders
