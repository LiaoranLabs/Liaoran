# Liaoran

Liaoran 是一个面向个人执行流的工作台：先把事情从脑子里收集出来，再把每条事项澄清成可执行的下一步，最后把合适的任务交给 AI agent 跟进。

核心产品循环是 GTD 风格的个人工作流，而不是通用项目管理：

1. 捕获：把想法、承诺、待办放进 Inbox。
2. 澄清：把 Inbox 项拆成结果、下一步、项目或等待事项。
3. 聚焦：从 Today、Filters、标签和项目视图里选择当前该做什么。
4. 委派：把边界清楚的任务交给配置好的 agent，并带上项目上下文。

Boards、Projects、Labels、Memory、Tools 和 agent runs 都服务于这个循环。

## 仓库结构

```text
apps/
  web/        React + Vite 前端
  cloud/      Cloudflare Worker API，包含 Hono、Better Auth、D1、Durable Objects 和 agent runtime
  desktop/    Electron 桌面壳，加载 Cloud Worker / Web UI
  mobile/     Expo + React Native 移动端
packages/
  shared/     跨端 schema、类型、hooks、工具函数和本地化资源
  agent-core/ agent run 类型、prompt kind 注册和 agent hooks
```

## 技术栈

- Workspace：pnpm 10 + Turborepo
- Web：React 19、Vite、React Router、TanStack Query / DB、Tailwind CSS
- Cloud：Cloudflare Workers、Hono、Better Auth、Drizzle ORM、D1、R2、Durable Objects
- Mobile：Expo、React Native、NativeWind
- Desktop：Electron、electron-builder
- Tests：Vitest、Node test runner、TypeScript `tsc --noEmit`

## 快速开始

```bash
pnpm install
cp apps/cloud/.dev.vars.example apps/cloud/.dev.vars
pnpm --dir apps/cloud db:migrate:control:local
pnpm dev
```

`pnpm dev` 通过 Turbo 启动有 `dev` 脚本的 workspace。默认入口：

```text
Web:    http://localhost:5173
Worker: http://localhost:8787
```

在容器或 dev-proxy 环境里，浏览器看到的 host 可能是 `host.docker.internal`。`BETTER_AUTH_URL` 必须和浏览器地址栏里的 origin 一致，否则 cookie 会落到错误域名上。

本地登录页可以直接输入显示名；开发数据常用 `zweb`。

## 根命令

```bash
pnpm dev       # 启动本地开发环境
pnpm build     # 通过 Turbo 构建可构建的 workspace
pnpm lint      # 运行各 workspace 的类型检查/静态检查
pnpm test      # 运行各 workspace 的测试
```

桌面端打包命令保留在根目录，方便发布入口统一：

```bash
pnpm dist
pnpm dist:mac
pnpm dist:mac:x64
pnpm dist:mac:arm64
pnpm dist:mac:universal
pnpm dist:linux
pnpm dist:win
```

数据库和部署命令只在 `apps/cloud` 内维护，避免根目录出现无目标的 Turbo 聚合命令：

```bash
pnpm --dir apps/cloud db:generate:control
pnpm --dir apps/cloud db:generate:user
pnpm --dir apps/cloud db:migrate:control:local
pnpm --dir apps/cloud db:migrate:control
pnpm --dir apps/cloud run deploy
```

更多 Cloudflare、secrets、OAuth、D1 和部署细节见 `apps/cloud/README.md`。

## 包内常用命令

```bash
pnpm --dir apps/web dev
pnpm --dir apps/web build
pnpm --dir apps/web lint
pnpm --dir apps/web test

pnpm --dir apps/cloud dev
pnpm --dir apps/cloud lint
pnpm --dir apps/cloud test

pnpm --dir apps/mobile start
pnpm --dir apps/mobile build:rnw
pnpm --dir apps/mobile deploy:rnw
pnpm --dir apps/mobile ios
pnpm --dir apps/mobile android
pnpm --dir apps/mobile lint
pnpm --dir apps/mobile test

pnpm --dir apps/desktop start
pnpm --dir apps/desktop build
```

`apps/mobile build:rnw` 会生成 `apps/mobile/dist/` 静态 RNW 产物，可用任意静态服务器、CDN 或静态托管平台发布；`apps/mobile deploy:rnw` 会先构建，再把这个目录发布到 Cloudflare Pages 项目 `liaoran-mobile`。构建前用 `LIAORAN_CLOUD_URL=...` 指向目标 Cloud/API。构建阶段只嵌入这个地址，不会主动请求 API；脚本会清 Metro cache，确保每次 env 变化都会进入产物。请求发生在浏览器打开 `dist` 之后，本地 LAN 预览需要 Cloud 端以 `IS_DEV=1` 运行来信任类似 `http://192.168.1.5:4174` 的前端 Origin。生产默认信任 `https://m.liaoran.com` 调用 `https://liaoran.com` API；其他 Pages/custom domain origin 需要加到 Cloud Worker 的 `BETTER_AUTH_TRUSTED_ORIGINS`。

## 开发约定

- 根 `package.json` 只保留跨 workspace 的通用命令和桌面端发布入口。
- Cloud 数据库命令使用 package-scoped 脚本，避免误把远程迁移包装成根命令。
- UI 文案和本地化 key 要同步更新 `packages/shared/src/locales/schema.ts`、`en.ts`、`zh-CN.ts`。
- 改用户可见行为时添加聚焦的回归测试；纯文档/脚本整理至少跑 JSON 校验和相关 Turbo dry-run。
- 不要把原始 API key 或 credential 写入 agent transcript、日志或 README 示例。
