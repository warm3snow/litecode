# Litecode 实现计划

> 日期：2026-12-28
> 形态：Tauri 2 桌面端 + 本地 Bun/TypeScript daemon（sidecar），非浏览器 Web 应用。

## 目标

实现一个免登录、纯本地的个人 code 办公台，只保留三块核心能力：

- **Project**：项目与本地代码目录。
- **Issue**：看板、详情、评论、指派 Agent、状态流转。
- **Agent**：配置本地 coding agent CLI，接单后在工作目录执行，流式日志回传并把结果写回 Issue 评论。

## 架构

```
Tauri 窗口（React + Vite，内嵌静态资源）
        │  invoke("daemon_info") / listen("daemon-ready")
        ▼
Rust 壳：生成随机 token，拉起 sidecar daemon，退出时清理子进程
        │  HTTP API + WebSocket（127.0.0.1 随机端口）
        ▼
Bun daemon（编译为单二进制）
  ├─ SQLite（~/.litecode/litecode.db）
  ├─ Store：projects / issues / comments / agents / runs / run_events
  ├─ Runner：启动 CLI、解析事件流、超时/取消、回写评论与状态
  └─ Providers：claude / codex / codebuddy / opencode / custom / demo
```

## 数据模型

- `projects(id, name, key, description, repo_path, created_at, updated_at)`
- `issues(id, project_id, number, title, description, status, priority, assignee_agent_id, created_at, updated_at)`
- `comments(id, issue_id, author_type, author_id, author_name, body, created_at)`
- `agents(id, name, provider, model, command, args, description, auto_approve, created_at, updated_at)`
- `runs(id, issue_id, agent_id, status, prompt, output, error, exit_code, created_at, started_at, finished_at)`
- `run_events(id, run_id, seq, type, content, created_at)`

Issue 状态：`backlog` / `todo` / `in_progress` / `in_review` / `done`。
Run 状态：`queued` / `running` / `succeeded` / `failed` / `canceled`。

## 关键行为

1. 新建 Issue 时若指定 Agent 且状态为 `todo` / `in_progress`，自动启动 run。
2. Run 开始时 Issue 进入 `in_progress`；成功后 Agent 输出写入评论，Issue 进入 `in_review`；失败或取消后若仍在 `in_progress` 则退回 `todo`。
3. 同一 Issue 同时只允许一个活跃 run。
4. 项目未填 `repo_path` 时使用 `~/.litecode/workspaces/<project-id>`；填了但不存在则拒绝执行。
5. daemon 重启时把遗留的 `running` / `queued` run 标记为失败，Issue 退回 `todo`。
6. 所有 HTTP `/api/*` 与 WebSocket 连接都要求启动时随机生成的 token；服务只监听 `127.0.0.1`。
7. Agent 默认不跳过权限确认；创建 Agent 时可显式开启“自动批准工具调用”。

## API

- `GET /health`
- `GET /api/providers`、`GET /api/agents`、`POST /api/agents`、`PATCH /api/agents/:id`、`DELETE /api/agents/:id`
- `GET /api/projects`、`POST /api/projects`、`PATCH /api/projects/:id`、`DELETE /api/projects/:id`
- `GET /api/issues?project_id=&status=`、`POST /api/issues`、`GET /api/issues/:id`、`PATCH /api/issues/:id`、`DELETE /api/issues/:id`
- `POST /api/issues/:id/comments`
- `POST /api/issues/:id/run`、`POST /api/issues/:id/cancel`
- `GET /api/runs/:id`
- `WS /ws?token=`：推送 `issue.updated`、`run.updated`、`run.event`、`agent.updated`、`project.updated`

## 任务拆分

1. 初始化仓库、脚本与设计文档。
2. Store 测试先行：项目、Issue、评论、Agent、Run 事件、级联删除、重启恢复。
3. Provider 解析器测试先行：Claude/CodeBuddy 流、Codex JSONL、OpenCode JSONL、纯文本。
4. Runner 测试先行：Demo 成功流、真实子进程（fixture 脚本）成功/失败/取消、自动评论与状态流转。
5. Server 测试先行：鉴权、CRUD、启动 run、WebSocket 广播。
6. Tauri 壳与前端：Rust 拉起 sidecar；React 三视图（Board / Projects / Agents）+ Issue 详情抽屉 + 日志流。
7. 构建 macOS amd64 `.app` / `.dmg`，跑全部测试并做端到端验证。

## 技术栈

- daemon：Bun 1.1+、TypeScript、`bun:sqlite`、`zod`
- 桌面壳：Tauri 2、Rust stable
- 前端：React 19、TypeScript、Vite、lucide-react、内嵌字体
- 平台：优先 macOS x86_64，保留 macOS arm64、Linux、Windows 构建脚本
