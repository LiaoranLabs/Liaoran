# Liaoran（了然）

<img src="logo.svg" width="96" alt="Liaoran logo">

[English](README.md) · 简体中文

**又一个以人为本的待办应用，内置 AI 智能体。部署在 Cloudflare 的无服务器平台上。**

[打开网页版](https://liaoran.com/) · [在 App Store 下载](https://apps.apple.com/app/liaoran-get-things-done/id6772566021)

把想法和承诺收进「收件箱」，再整理成下一步行动、项目、等待项或参考资料。从「今天」安排要做的事，也可以按项目、标签和情境筛选任务。把目标清楚的任务交给 AI 智能体，让它使用项目上下文、记忆和你启用的工具来完成。

![Liaoran 网页版的命令面板和移动端的任务录入界面](docs/screenshot/example.png)

## 自定义智能体工作流

把任务交给 AI 智能体，在任务描述里写清要做的事。可以设置触发器，在任务新建或被修改时自动运行，也可以指定运行时间，按需重复执行。

例如，让智能体整理新进收件箱的事项，或者每周一检查「等待」列表，在需要你跟进的任务上留言。

## 项目工程

主站 Web 应用和 API 采用 Serverless 架构，一起部署在 Cloudflare Workers。React Native Web 版本由 Cloudflare Pages 托管。Durable Objects 协调实时同步和定时任务，R2 存储工作区文件，Worker 通过 Hyperdrive 连接 PostgreSQL。

## 仓库结构

```text
apps/
  web/         React + Vite Web 应用
  cloud/       Cloudflare Worker API、Web 静态资源、Durable Objects、
               PostgreSQL、R2、计费、身份验证和智能体运行时
  mobile/      Expo + React Native 移动应用，支持 React Native Web 导出
packages/
  shared/      跨平台 schema、类型、Hooks、工具函数、任务解析、
               计费辅助函数、翻译和主题注册表
  agent-core/  智能体运行类型、提示词类型注册和共享 Hooks
```

Logo 的几何构造、浏览器演示和 SVG 导出见 [docs/design/logo](docs/design/logo/README.md)。

## 技术栈

- 工作区使用 pnpm 10 和 Turborepo。
- Web 使用 React 19、Vite、React Router、TanStack Query、Tailwind CSS 和 shadcn 风格的基础组件。
- Cloud 使用 Cloudflare Workers、Hono、Better Auth、Drizzle ORM、通过 Hyperdrive 接入的 PostgreSQL、R2、Dynamic Workers，以及 Cloudflare 和 AI SDK 提供的智能体运行时。
- 移动端使用 Expo、React Native、NativeWind、RevenueCat 内购和 React Native Web。
- 项目使用 Vitest 和 Node.js 测试运行器，并通过 TypeScript 的 `tsc --noEmit` 检查类型。

## 快速开始

```bash
pnpm install
cp apps/cloud/.dev.vars.example apps/cloud/.dev.vars
```

在 `apps/cloud/.dev.vars` 中至少配置以下变量。

```bash
BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
BETTER_AUTH_URL=http://localhost:8787
IS_DEV=1
```

创建一个空的本地 PostgreSQL 数据库，再执行初始化并启动工作区。

```bash
pnpm --dir apps/cloud db:init:local
pnpm dev
```

初始化命令在事务中为新数据库应用全部 PostgreSQL 迁移。默认连接 `host.docker.internal:5432/liaoran`，请提前创建该数据库。需要调整连接时，设置 `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`。旧版 SQLite 数据需另行导入，数据库迁移由初始化命令负责。

`pnpm dev` 通过 Turbo 启动所有提供 `dev` 脚本的工作区。默认访问地址如下。

```text
Web:    http://localhost:5173
Worker: http://localhost:8787
```

在容器或开发代理环境中，浏览器可能通过 `host.docker.internal` 访问 Worker。将 `BETTER_AUTH_URL` 设为浏览器实际使用的源地址，Better Auth 才能把 Cookie 设置到正确的主机。

启用 `IS_DEV=1` 后，使用邮箱地址和固定的开发验证码 `000000` 登录。注册和登录时需要确认页面展示的服务条款、隐私政策和 AI 数据处理说明。

## 部署配置

仓库中的应用标识符、EAS 项目 ID、Cloudflare 资源名称和服务地址用于官方 Liaoran 应用。部署独立实例时，请使用自己的资源和凭据，并配置 `apps/cloud/wrangler.jsonc`、OAuth 回调源地址和计费产品。 [Cloud 文档](apps/cloud/README.md) · [移动端文档](apps/mobile/README.md)

构建独立移动应用时，将 `LIAORAN_CLOUD_URL` 设为自己的 API 源地址，将 `EAS_PROJECT_ID` 设为自己的 Expo 项目 ID。需要 Android 通知时，将 `GOOGLE_SERVICES_JSON` 设为自己的 Firebase 客户端配置文件路径。把客户端 API 密钥限制在应用使用的 API 范围内，并在 Git 之外保管服务账户密钥和应用商店签名凭据。

要使用 Google Analytics 4 统计页面访问、会话和活跃用户，在 Web 构建时设置 `VITE_GA_MEASUREMENT_ID`，在移动 Web 导出时设置 `EXPO_PUBLIC_GA_MEASUREMENT_ID`。两端可以使用同一个网页数据流的 `G-…` 衡量 ID。请关闭该数据流的“增强型衡量”，避免自动采集原始网址或重复计算浏览器历史记录中的页面跳转。

EAS 的 `production` 和 `production-apk` 构建已设置 `FIREBASE_ANALYTICS_ENABLED=true`。把 Android 的 `google-services.json` 和 iOS 的 `GoogleService-Info.plist` 放在 `apps/mobile/` 下即可。Git 忽略这两个文件，EAS 从本地构建时会将它们打包。CI 可通过 `GOOGLE_SERVICES_JSON` 和 `GOOGLE_SERVICES_PLIST` 文件变量指定路径。更换 Firebase 项目时，请核对 Expo 的 Android 推送凭据。详见[移动端配置和验证方法](apps/mobile/README.md#google-analytics-4)。

PostHog 单独启用。将 `apps/web/.env.example` 复制到 Git 忽略的本地环境变量文件，填写 `VITE_POSTHOG_KEY` 和 `VITE_POSTHOG_HOST`。Vite 会把这些值传给浏览器，请只填写公开的客户端标识和项目令牌。

## 许可证

Liaoran 使用带有商业使用限制的源码公开许可证 Liaoran Community License 1.0。它允许个人使用、企业内部使用和非商业社区分支。竞争性付费托管和商业衍生版本的分发，包括贴牌 Web 和移动应用，需要向 Rillwell Technology Pte. Ltd. 取得单独的商业许可。 [许可证全文](LICENSE)

许可使用示例、贡献条款和私下报告漏洞的方式见以下文件。 [LICENSING.md](LICENSING.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md)

## 根目录命令

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 通过 Turbo 启动本地开发 |
| `pnpm build` | 通过 Turbo 构建提供 `build` 脚本的工作区 |
| `pnpm lint` | 运行各工作区的类型和静态检查 |
| `pnpm test` | 运行各工作区的测试 |

Cloud 数据库初始化和部署命令在 `apps/cloud` 包下运行。

```bash
pnpm --dir apps/cloud db:init:local
pnpm --dir apps/cloud db:init
```

日常用 `pnpm --dir apps/cloud run deploy` 发布 Worker 和 Web，复用线上 Sandbox 镜像。首次部署或修改 Sandbox 镜像、容器配置时，运行 `pnpm --dir apps/cloud run deploy:full`。

[查看 Cloud 资源、密钥和部署配置](apps/cloud/README.md)

## 各应用命令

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
```

`apps/mobile` 的 `build:rnw` 命令会在 `apps/mobile/dist/` 生成 React Native Web 的静态文件，可通过静态服务器提供，或部署到 Cloudflare Pages。`deploy:rnw` 会构建并发布到 `liaoran-mobile` Pages 项目的 `master` 分支。

构建 React Native Web 前，设置 `LIAORAN_CLOUD_URL` 指向目标 Worker 或 API 的源地址。构建产物只嵌入该地址，浏览器打开页面时才会发起 API 请求。

局域网预览时，Cloud Worker 需要启用 `IS_DEV=1`，以信任本机或局域网地址，例如 `http://192.168.1.5:4174`。生产环境默认信任 `https://m.liaoran.com` 对 `https://liaoran.com` 的请求。使用其他 Pages 域名或自定义域名时，将对应源地址加入 Worker 的 `BETTER_AUTH_TRUSTED_ORIGINS`。

## 数据模型

- PostgreSQL 存储账号、会话、计费、权益、用量、任务、项目、标签、评论、通知、分享和同步状态。
- 用户数据表以 `user.id` 为 `tenant_key`，使用租户范围内的复合键和强制行级安全策略。全局数据和租户数据共用 `apps/cloud/src/db/index.ts` 中的访问入口。租户上下文在使用受限角色的事务中设置。
- `UserData` 协调 WebSocket 和定时任务。业务数据通过 PostgreSQL 访问。
- Agent 和 UserWorkspace 各自管理对应的 Durable Object 存储。工作区文件存放在 R2，客户端离线数据存放在 SQLite。
- 该数据库处理事务，部署时请关闭 Hyperdrive 查询缓存。

[查看 PostgreSQL 初始化和运行时角色授权步骤](apps/cloud/README.md)

## 开发约定

- 根目录的 `package.json` 只放跨工作区的命令。
- Cloud 的数据库和部署命令放在 `apps/cloud` 包中。
- 修改用户可见文案或翻译键时，同步更新 `packages/shared/src/locales/schema.ts`、`en.ts` 和 `zh-CN.ts`。
- 用户可见行为变更应有针对性的回归测试。纯文档修改运行相关的轻量检查。
- 在 README 示例、日志和智能体对话记录中，用占位值替代真实的 API 密钥、OAuth 密钥、计费密钥和其他凭据。
