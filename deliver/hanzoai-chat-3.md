# PR / 接单准备：[Intern] Static SPA build against local `hanzoai/engine` + Playwright streaming smoke tests

- 仓库：hanzoai/chat ｜ issue #3 ｜ 标签：bounty, intern, triaged
- 链接：https://github.com/hanzoai/chat/issues/3
- 状态：open ｜ 评论数：4
- 认领：未指派
- 评论区暂无已提 PR 链接

## 一、issue 原文要点
**Track:** Pod D — Desktop, Mobile & Web (Task #38)
**Onboarding Guide:** https://docs.hanzo.ai/docs/contributing/oss-onboarding
**Bounty Program:** https://hanzo.ai/bounty

## Objective
Build `hanzoai/chat` pointed at `VITE_HANZO_API=http://127.0.0.1:1234`, verify streaming Markdown, syntax-highlighted code blocks, KaTeX math, and local history persistence, and add Playwright smoke tests.

## Getting Started
```bash
git clone https://github.com/hanzoai/chat.git && cd chat
```
Quick build / test command: `pnpm install && pnpm build`

## Acceptance Criteria (Definition of Done)
- [ ] Confirm static export builds cleanly and runs against local `hanzo-engine`.
- [ ] Add automated smoke tests covering message send, streaming render, and reload persistence.
- [ ] Paste reproducible build/test output in your PR description and reference this issue (`Closes #<number>`).
- [ ] If you hit any broken setup step or unclear docs along the way, include a quick fix in `README.md` or open a companion PR on `hanzoai/docs`.


## 二、本地复现（建议步骤）
    git clone https://ghproxy.net/https://github.com/hanzoai/chat.git
    cd chat
    # 按 README 安装依赖并运行现有测试

## 三、改动计划（待填）
- [ ] 定位相关文件：
- [ ] 最小可合入改动：
- [ ] 新增/更新测试：

## 四、PR 描述草稿
### What
修复 hanzoai/chat #3：[Intern] Static SPA build against local `hanzoai/engine` + Playwright streaming smoke tests

### How
（一两句说明改动思路，注明影响范围）

### Test
- 本地跑通README命令
- 新增用例覆盖该问题

### Checklist
- [ ] 代码风格与仓库一致
- [ ] 未改动无关文件
- [ ] 无新增依赖（或已说明必要性）
