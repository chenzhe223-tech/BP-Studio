# BanaPost

出海海报工坊 · **By DAVYLAB**（基于 Nano Banana 3 与 DAVYLAB Brand System V2.0 构建）。

## 自动部署配置（GitHub + Cloudflare Workers Static Assets）
本仓库已内置 `wrangler.jsonc`（`name: "bp-studio"`, `assets.directory: "."`）：
- **Build command**：留空
- **Deploy command**：`npx wrangler deploy`（Cloudflare 默认值，无需任何额外参数）
- 每次向 `main` 分支执行 `git push`，Cloudflare 将自动构建并全量上线。
