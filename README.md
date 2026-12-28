# Litecode

一个免登录、纯本地的个人 code 办公台。**Tauri 2 桌面应用 + 本地 Bun/TypeScript daemon**，只保留三件事：

- **Project**：项目与本地代码目录
- **Issue**：看板、详情、评论、优先级、指派、验收
- **Agent**：驱动本机已登录的 coding agent CLI，接单执行、实时日志、结果回写评论

没有账号、没有云端、没有团队权限、聊天渠道、定时任务、移动端或 Git 平台集成。所有数据都在 `~/.litecode/litecode.db`。

## 功能

- 五列看板：待规划 / 待办 / 进行中 / 待验收 / 已完成，支持拖拽流转
- 新建 Issue 时可指派 Agent；状态为「待办 / 进行中」时自动开始运行
- Agent 运行中实时推送日志（工具调用、工具结果、思考、输出、stderr）
- 成功后自动把 Agent 输出写入评论，并把 Issue 移到「待验收」；失败或取消退回「待办」
- 同一 Issue 同时只允许一个活跃运行；支持手动停止、超时终止、重启恢复
- 本机 CLI 自动探测：Claude Code、Codex、CodeBuddy、OpenCode
- 自定义命令 Agent：prompt 从 stdin 传入，工作目录为项目目录
- 内置 Demo Agent：不调用任何模型，用于体验完整流程
- 执行记录可回看：每次运行的最终输出、错误、退出码与完整日志

## 支持的 Agent CLI

| Provider | 可执行文件 | 调用方式 |
|---|---|---|
| Claude Code | `claude` | `claude -p --output-format stream-json --input-format stream-json --verbose`，prompt 走 stdin |
| Codex | `codex` | `codex exec --json --skip-git-repo-check -C <cwd> ... <prompt>` |
| CodeBuddy | `codebuddy` / `cbc` | 与 Claude Code 相同的 stream-json 协议 |
| OpenCode | `opencode` | `opencode run --format json ... <prompt>` |
| 自定义命令 | 任意可执行文件 | 执行命令 + 额外参数，prompt 写入 stdin |
| Demo Agent | 内置 | 本地模拟流式事件，不调用模型 |

Agent 默认**不会**跳过 CLI 的权限确认；创建 Agent 时可显式开启「自动批准工具调用」，此时会传入各 CLI 的跳过权限参数（例如 Claude/CodeBuddy 的 `--dangerously-skip-permissions` / `-y`，Codex 的 `--dangerously-bypass-approvals-and-sandbox`，OpenCode 的 `--auto`）。请只在信任的项目里开启。

也可用环境变量覆盖可执行文件路径：`LITECODE_CLAUDE_PATH`、`LITECODE_CODEX_PATH`、`LITECODE_CODEBUDDY_PATH`、`LITECODE_OPENCODE_PATH`。

## 架构

```
Tauri 窗口（React 19 + Vite，构建后内嵌进应用）
        │ invoke("daemon_info") / listen("daemon-ready")
        ▼
Rust 壳：生成随机 token，拉起 sidecar daemon，退出时清理子进程
        │ HTTP API + WebSocket（127.0.0.1 随机端口，X-Litecode-Token 鉴权）
        ▼
Bun daemon（编译为单二进制）
  ├─ SQLite（~/.litecode/litecode.db，WAL）
  ├─ Store：projects / issues / comments / agents / runs / run_events
  ├─ Runner：启动 CLI、解析事件流、超时/取消、回写评论与状态
  └─ Providers：claude / codex / codebuddy / opencode / custom / demo
```

开发模式下 Rust 壳用 `bun run daemon/src/main.ts` 直接运行源码；发布模式下运行打包在 `Contents/Resources/bin/litecode-daemon`（Windows 为 `bin\litecode-daemon.exe`）的编译产物。

### 数据目录

默认 `~/.litecode/`，可用 `LITECODE_HOME` 覆盖：

- `litecode.db`：SQLite 数据库
- `workspaces/<project-id>/`：未绑定代码目录的项目使用的工作区

daemon 重启时会把遗留的 `queued` / `running` 运行标记为失败，并将对应 Issue 退回「待办」。

## 开发

环境要求：macOS（x86_64 / arm64）、Linux 或 Windows，**Bun 1.5+**、**Rust stable**；macOS 需要 Xcode Command Line Tools。

```bash
# 安装依赖
(cd daemon && bun install)
(cd app && bun install)

# 运行 daemon 测试（Store / 解析器 / Runner / HTTP+WS 服务）
cd daemon && bun test
bunx tsc --noEmit

# 启动桌面端开发模式（自动 stage sidecar 并运行 tauri dev）
cd .. && bun run dev:app
```

单独调试 daemon：

```bash
LITECODE_HOME=/tmp/litecode-dev LITECODE_TOKEN=dev bun run daemon/src/main.ts
# stdout 输出一行 LITECODE_READY={...}，包含 url / wsUrl / token
```

## 构建与安装

优先 macOS amd64（Intel）：

```bash
bun run build:mac-x64
```

其他平台：

```bash
bun run build:mac-arm64
bash scripts/build.sh x86_64-unknown-linux-gnu   # .deb / .AppImage
bash scripts/build.sh x86_64-pc-windows-msvc     # NSIS 安装包
```

构建脚本会：运行 daemon 测试 → 用 `bun build --compile` 生成对应平台的 daemon 单二进制 → 放到 `app/src-tauri/resources/bin/` → 调用 `tauri build` → 把产物收集到 `release/`。

macOS 产物：

- `release/litecode-0.1.0-macos-x64.dmg`
- `release/litecode-0.1.0-macos-x64.app.zip`

macOS 构建默认使用 ad-hoc 签名（`signingIdentity: "-"`），首次打开如遇 Gatekeeper 提示，请右键应用选择「打开」。正式分发需要配置 Apple Developer 签名与公证。

## 使用流程

1. 打开应用，新建项目（可绑定一个本地代码目录；留空则使用内部工作区）。
2. 到「Agent」页新建 Agent：选一个已安装的 CLI，或 Demo Agent。
3. 回到看板新建 Issue，指派 Agent 并保持状态为「待办 / 进行中」——保存后自动开始运行。
4. 点击卡片打开详情，查看实时日志、最终输出与评论；完成后 Issue 自动进入「待验收」。
5. 验收通过后拖到「已完成」，或继续在评论里补充意见后再次运行。

## HTTP API 摘要

所有 `/api/*` 请求需要 `X-Litecode-Token` 或 `Authorization: Bearer <token>`；`GET /health` 无需鉴权。WebSocket 为 `/ws?token=<token>`。

- `GET /api/bootstrap`
- `GET|POST /api/projects`、`PATCH|DELETE /api/projects/:id`
- `GET|POST /api/agents`、`PATCH|DELETE /api/agents/:id`
- `GET|POST /api/issues`、`GET|PATCH|DELETE /api/issues/:id`
- `POST /api/issues/:id/comments`
- `POST /api/issues/:id/run`、`POST /api/issues/:id/cancel`
- `GET /api/runs/:id`、`GET /api/runs/:id/events`
- `GET /api/providers`

## 目录结构

```
daemon/                 Bun + TypeScript 本地 daemon
  src/store.ts          SQLite 数据层
  src/runner.ts         Agent 运行器（子进程、流式解析、超时/取消）
  src/providers/        CLI 探测、调用参数与事件流解析
  src/server.ts         本地 HTTP API + WebSocket 事件广播
  src/main.ts           启动入口
  test/                 bun:test 测试
app/                    Tauri 2 桌面端
  src/                  React + Vite 界面
  src-tauri/            Rust 壳、配置、图标与 sidecar 资源
scripts/                构建与开发脚本
docs/plans/             设计与实现计划
```

## 致谢与许可

- 架构参考了 MIT 许可的 [litebuddy](https://github.com/warm3snow/litebuddy)，详见 `THIRD_PARTY_NOTICES.md`。
- 未使用 Multica 的 Go 代码、界面或品牌素材。
- Litecode 自身以 MIT 许可发布，见 `LICENSE`。
