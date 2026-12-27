# CF Launchpad

一个**100% 运行在 Cloudflare Workers（with Static Assets）上、零数据库、无状态**的 Cloudflare Pages / Workers 可视化部署发射台。任何用户都可直接在浏览器中使用，所有 Cloudflare / GitHub Token 与项目台账仅保存在当前浏览器的 `localStorage` 中，服务端只在单次请求内存中转调用官方 API，绝不持久化任何敏感凭证。

## 核心特性

1. **零服务端存储 & 公开无状态安全设计**
   - 无数据库、无服务器端密码、无用户凭证落盘；
   - 同源校验与 `application/json` 强制策略阻断跨站 CSRF 与 DNS Rebinding，内置请求限流与响应头加固。
2. **GitHub 仓库智能识别**
   - 绑定 GitHub PAT 后可直接下拉选择私有/公有仓库，或直接粘贴任意公开仓库链接；
   - 自动读取文件树、`package.json`、`wrangler.*`、`.env.example` 与 `schema.sql`，推断框架类型、构建命令、输出目录及 KV/D1/R2 绑定。
3. **三种纯云端零配置部署模式**
   - **自动注入 GitHub Actions（全能推荐）**：自动在 Cloudflare 创建/复用 KV/D1/R2 并回填 `wrangler.jsonc`，生成带 D1 远程迁移和构建部署的工作流提交至仓库，同时使用纯 Web 标准 `crypto_box_seal` 加密写入 `CLOUDFLARE_API_TOKEN` 等 Secrets；
   - **绑定 Cloudflare 原生 Git CI/CD**：关联 GitHub 仓库与分支至 Cloudflare Pages 并触发首次构建；
   - **纯静态/产物在线直传（Direct Upload）**：无需构建命令，直接在 Worker 内存中拉取静态仓库文件、计算 BLAKE3 哈希并直传上线。
4. **一键绑定域名与 DNS**
   - 自动拉取账号下全部托管根域名，填入子域前缀即可自动配置 DNS CNAME、绑定自定义域名并等待 SSL 激活。

## 本地开发与部署上线

> 环境要求：**Node.js >= 20**

```bash
# 1. 安装依赖
npm install

# 2. 本地开发（Vite + 无状态 Hono API）
npm run dev

# 或使用 Wrangler 本地边缘沙盒模拟运行
npm run build
npm run dev:worker

# 3. 一键部署至 Cloudflare Workers（静态资源直出 + /api/* 进 Worker）
npm run deploy
```

> 可选环境变量：`ALLOWED_ORIGINS`（如需允许额外跨域来源，多个以英文逗号分隔）。
