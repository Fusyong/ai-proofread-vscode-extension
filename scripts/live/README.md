# Live 工作流实测（可选）

真实调用 DeepSeek / 维基 / 网页检索等，验证：

- 无人干预参考资料检索（多段书稿）
- 串行翻译 + 翻译记忆
- 串行校对 + 编辑记忆

**不会**进入 `npm test`，也**不会**打进 VSIX（`.vscodeignore` 已排除 `scripts/**`）。

## 前置条件

1. 用户或进程环境变量：`DEEPSEEK_API_KEY`
2. 本地参考资料目录（默认 `test/references`，可用环境变量覆盖）：
   ```text
   AI_PROOFREAD_LIVE_REFS=D:\path\to\references
   ```
3. 词典路径以测试内 `localDicts` 配置为准（可按本机修改 `live-workflow.live.test.ts`）
4. 维基若需代理：系统 IE 代理 / Lantern；勿给 DeepSeek 设全局 `HTTPS_PROXY`

## 运行

```bash
npm run test:live
```

或只跑某一用例：

```bash
npx vitest run --config scripts/live/vitest.live.config.ts -t "serial translate"
```

## 目录

| 路径 | 用途 |
|------|------|
| `fixtures/` | 可提交的样段 / JSON 单元（源真相） |
| `.run/` | 每次运行的工作区、过程文件、报告（已 gitignore） |

每次开跑会将 `fixtures/` 中的输入样段同步到 `.run/`；报告与记忆写在 `.run/`，不污染 `fixtures/`。
