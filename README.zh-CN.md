# Litecode

[English](README.md) | [简体中文](README.zh-CN.md)

[![GitHub release](https://img.shields.io/github/v/release/warm3snow/litecode?color=18181b)](https://github.com/warm3snow/litecode/releases/latest)
[![License: MIT](https://img.shields.io/github/license/warm3snow/litecode?color=7ddc9a)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-blue)](#安装)

**把任务交给 AI，验收结果，保留所有文件。**

Litecode 是一款免费桌面应用，为 AI 助手提供一个真正的工作场所。用自然语言写下要做的事，电脑上已安装的 AI 工具会在本地文件夹中完成它。完成后结果会等待你确认：接受结果，或留下评论说明需要修改什么。它适用于文档、图片、视频、网站和代码——不只是编程。

[官网](https://warm3snow.github.io/litecode/) · [下载](https://github.com/warm3snow/litecode/releases/latest) · [版本发布](https://github.com/warm3snow/litecode/releases) · [更新日志](CHANGELOG.md) · [LLM 摘要](llms.txt) · [X / Twitter](https://x.com/warm2snow)

<p align="center">
  <a href="https://warm3snow.github.io/litecode/">
    <img src="site/screenshots/hero.png" alt="Litecode 任务看板，包含待办、进行中、待验收和已完成列" width="860">
  </a>
</p>

## 为什么选择 Litecode

- **用看板而不是聊天窗口。** 每个需求都是一张卡片，在待办 → 进行中 → 待验收 → 已完成之间流转。一眼看出哪些在等待、哪些在运行、哪些需要检查。
- **没有你的确认，就不会「完成」。** AI 输出会作为评论发布并停留在待验收。接受即可完成，或评论说明需要修改，任务会回到待办重新执行。只有点击「启动」或开启自动运行时才会开始运行。
- **AI 能真正看到的反馈。** 把截图粘贴到评论中并说明要改什么。在待验收中发送评论会让任务回到待办，下一次运行会复用同一个 Agent 会话并带上评论和截图文件。Agent 工作期间发送的评论会排队并按顺序执行。
- **需要时可以完全放手。** 为任务开启自动运行后，已分配的 Agent 会在创建任务时启动，并在待验收中发送反馈评论、重新打开或移至待办后自动再次启动。你只需要负责验收。
- **助手与定时自动化任务。** 助手对话使用默认智能体（可在智能体中标记默认项，未标记则使用第一个智能体），支持可编辑的灵魂（Soul）与记忆（Memory），并可用自然语言创建定时或周期性的自动化任务。回复过程中可以继续发送消息进行插话或排队，可回退到任意一条用户消息之前，并支持 `/clear`、`/undo`、`/stop`、`/agent`、`/help` 等斜杠命令。每次运行都会在对应项目中创建任务并自动启动智能体。
- **支持任意类型的交付物。** 把项目指向任意本地工作区文件夹——文档、图片、视频、网站或代码——或使用内置工作区。Git 是可选的：需要 diff 时开启「启用 Git」，已有 Git 仓库可继续使用。完成的文件会直接落在预期位置。
- **使用电脑上已有的 AI。** 自动检测 Claude Code、Codex、CodeBuddy、Gemini CLI、OpenCode 以及 19 种 ACP Runtime，也支持自定义命令。缺失的运行时可在应用内安装或更新，每个 Agent 都可以选择自己的模型。无需粘贴 API Key，也不锁定模型。
- **保存一次即可复用的工作方式。** Skills 是简短的指令集——语气风格、设计检查清单、评审流程——可绑定到任意 Agent，让每次运行都遵循它。
- **实时观看并检查结果。** 实时跟随步骤和输出，从讨论区或运行列表重新打开任意历史运行。每个任务页面提供两种验收视图：适用于 Git 工作区的任务级 **改动** diff，以及适用于任意工作区的只读 **文件浏览**。文件浏览支持搜索文件、标记已修改文件，并预览文本、Markdown 表格、图片、视频、音频和 PDF，还提供 Finder、终端和路径的右键操作。需要更多空间时可最大化面板。项目支持紧凑卡片和列表两种展示方式。
- **英文 / 简体中文。** 应用和官网可随时在英文与简体中文之间切换，并记住你的选择。
- **保持低调。** 关闭窗口后运行仍会继续——Litecode 会最小化到菜单栏/系统托盘，点击可显示或隐藏窗口，托盘菜单可完全退出。本地轻量：无账号、无云端、无订阅。项目、任务、Agent、Skill 和运行历史保存在 `~/.litecode/litecode.db`。

## 工作原理

1. **创建项目。** 选择电脑上的文件夹，或使用内置工作区。
2. **配置 Agent。** 选择由哪个 AI 应用执行工作，并绑定它应遵循的 Skill。
3. **描述任务。** 说明要做什么以及什么算好结果，然后分配 Agent 并点击「启动」。
4. **验收与调整。** 检查回复，在改动视图或工作区文件浏览中查看结果，然后接受完成——或带截图留下评论，任务会回到待办再次执行，并复用同一个 Agent 会话。

## 支持的工具

Claude Code、OpenAI Codex、CodeBuddy、Gemini CLI、OpenCode 以及 19 种 ACP Runtime，例如 GitHub Copilot CLI、Cursor CLI、Grok、Kimi Code、Qwen Code、Goose、Cline、Kilo Code 和 Kiro CLI。也支持自定义命令——任何从 stdin 读取提示词的可执行文件。

## Litecode 对比 Multica

[Multica](https://github.com/multica-ai/multica) 是与 Litecode 最接近的项目——两者都把 AI Agent 的工作放到看板上并等待人工确认结果。区别在于定位：Multica 是面向编码 Agent 的团队工作区，Litecode 是面向个人、可处理任意类型交付物的轻量本地应用。

| | Litecode | Multica |
|---|---|---|
| 适合场景 | 想要轻量、零配置、可处理任意类型工作的个人 AI 任务看板 | 需要共享 Agent 池、角色、定时任务和聊天触发的团队 |
| 安装配置 | 安装桌面应用并选择文件夹。无需服务器、无需注册。 | 注册 Multica Cloud、桌面端登录，或自托管整套服务（Docker Compose / Helm） |
| 账号与数据 | 无账号、无云端。所有数据保存在 `~/.litecode/litecode.db`（SQLite） | 需要账号。数据存储在 Multica Cloud 或你自己的 PostgreSQL 17 服务器 |
| 技术栈 | Tauri 2 + 本地 Bun/TypeScript daemon | Next.js Web + Go 后端 + Electron 桌面端 + Expo 移动端 |
| 工作类型 | 文档、图片、视频、网站和代码——任意本地文件夹 | 专注于编码 Agent、任务和 diff |
| AI 工具 | Claude Code、Codex、CodeBuddy、Gemini CLI、OpenCode、19 种 ACP Runtime、自定义命令 | 31 种编码 Agent CLI，如 Claude Code、Codex、Cursor、Copilot、OpenCode、CodeBuddy |
| 验收流程 | 显式启动（或可选自动运行）、待验收关卡、带队列且复用会话的截图反馈、任务级 Git diff 与带预览的工作区文件浏览 | Agent 认领任务，在评论中发布结果，并一起审查 diff |
| 团队与自动化 | 单用户本地运行；定时自动化任务在本地执行，无需服务器 | 工作区、角色、小组、共享 Agent 池、定时与 Webhook 运行、Slack / 飞书 / 钉钉 / Telegram 集成、移动端 |
| 许可证 | MIT | Multica 许可证（Apache 2.0 附加条件） |

两者都支持任务看板、多种 Agent CLI、Skills、运行历史和人工验收。如果多人共享 Agent 并需要共享权限、团队级定时任务或聊天触发，选择 Multica；如果你想要一个小巧、快速、本地运行、既能处理代码也能处理文档和媒体的工具，无需托管或注册，选择 Litecode。

## 安装

从 [Releases](https://github.com/warm3snow/litecode/releases/latest) 选择对应系统的安装包：

| 平台 | 文件 |
|---|---|
| macOS（Apple Silicon） | `litecode-1.1.0-macos-arm64.dmg` |
| macOS（Intel） | `litecode-1.1.0-macos-x64.dmg` |
| Windows（x64） | `litecode-1.1.0-windows-x64-setup.exe` |
| Linux（x64） | `litecode-1.1.0-linux-x64.deb` 或 `litecode-1.1.0-linux-x64.AppImage` |

1. 安装应用包。macOS 首次启动如果 Gatekeeper 提示，请右键应用并选择「打开」。
2. 确保至少安装并登录了上述一个 AI 应用。
3. 打开 Litecode，创建项目、创建 Agent，并添加第一个任务。

## 架构

```
Tauri 2 桌面窗口（React + Vite）
        │ 本地 HTTP API + WebSocket（127.0.0.1，token 鉴权）
        ▼
Rust 壳：启动和停止 sidecar daemon
        │
        ▼
Bun / TypeScript daemon（单二进制）
  ├─ SQLite 存储 — 项目、任务、评论、Agent、Skill、运行记录（~/.litecode/litecode.db）
  ├─ Runner — 启动所选 AI 应用，实时流式输出，恢复会话，处理超时和取消
  ├─ 适配器 — Claude Code、Codex、CodeBuddy、Gemini CLI、OpenCode、ACP Runtime、自定义命令
```

## 网络与隐私

Litecode 是本地优先的，没有账号、遥测、分析或云后端。桌面应用自身只会发起两类外部请求：

- **npm registry** — daemon 启动时，Litecode 会检查 Agent Runtime 包的最新版本，用于在 Agent Runtime 页面显示更新提示。设置 `LITECODE_VERSION_CHECK=0` 可关闭此检查；设置 `LITECODE_NPM_REGISTRY` 可指向镜像。
- **GitHub Releases** — 仅当你点击侧栏版本号旁的更新图标时，Litecode 会通过 GitHub Release 重定向和资产列表检查最新版本（结果缓存 10 分钟，API 仅作兜底）；如果版本更新，则下载并安装对应平台安装包（并校验 SHA-256 digest）。

其他所有操作都在你的机器上运行；Claude Code、Codex、CodeBuddy、Gemini CLI、OpenCode、ACP Runtime 或自定义 Runtime 发起的网络请求由这些工具及你的登录状态控制。

## 文档

- [架构](docs/ARCHITECTURE.md) — 组件、启动顺序、鉴权、运行生命周期、更新流程。
- [HTTP API](docs/API.md) — 路由、鉴权、事件和错误行为。
- [状态机](docs/STATE_MACHINE.md) — 任务与运行状态转换、自动运行、队列、恢复。
- [数据库](docs/DATABASE.md) — 表结构、迁移和保留说明。
- [开发指南](docs/DEVELOPMENT.md) — 本地配置、命令、测试和代码结构。
- [发布指南](docs/RELEASE.md) — 版本升级、CI、打包和更新信任模型。
- [安全策略](SECURITY.md) — 本地威胁模型和漏洞报告。
- [排障指南](docs/TROUBLESHOOTING.md) — 常见启动和运行时问题。
- [贡献指南](CONTRIBUTING.md) — 工作流程、术语和评审要求。

## 常见问题

**Litecode 免费开源吗？**
是的。Litecode 采用 MIT 许可证，可免费下载、使用、fork 和修改。没有账号、订阅或积分系统；它使用你已登录的 AI Runtime 的模型额度。

**Litecode 需要账号或云服务吗？**
不需要。Litecode 是本地优先的：运行 Tauri 2 桌面应用和本地 Bun/TypeScript daemon，项目、任务、Agent、Skill 和运行历史保存在 `~/.litecode/litecode.db`。Litecode 自身不发起账号、分析或遥测请求；唯一主动发起的请求是 npm registry 版本检查（可用 `LITECODE_VERSION_CHECK=0` 关闭）以及检查或安装应用更新时的 GitHub Releases 请求。其他网络请求由你选择的 AI Runtime 发起。

**Litecode 需要 Git 吗？**
不需要。Git 是可选的。项目使用单一工作区文件夹，代码或文档类项目可在项目对话框中开启 `Enable Git`；已有 Git 仓库不受开关影响，始终可用。当工作区是 Git 仓库时，改动视图会显示任务级 diff。文件浏览在任意工作区都可用，无论是否为 Git 仓库。

**Litecode 支持哪些 AI 工具？**
Claude Code、OpenAI Codex、CodeBuddy、Gemini CLI、OpenCode 以及 19 种 ACP Runtime，例如 GitHub Copilot CLI、Cursor CLI、Grok、Kimi Code、Qwen Code、Goose、Cline、Kilo Code 和 Kiro CLI。也支持自定义命令——任何从 stdin 读取提示词的可执行文件。

**如何查看任务产物？**
打开任意任务并使用改动 / 文件浏览面板。文件浏览是只读文件浏览器，支持搜索、已改动文件标记，以及文本/代码、Markdown 表格、图片、视频、音频和 PDF 预览；其他二进制文件可用系统应用打开。右键文件或文件夹可执行 Finder、终端和路径操作。面板可最大化。最终回答和历史运行位于任务讨论区和属性面板，所有交付物保存在项目工作区文件夹。

**为什么界面和文档同时使用「任务」和「Issue」？**
界面和用户文档称之为任务（Task）。HTTP API、SQLite 表结构和源码中使用 `issue` / `issues` 表示同一实体；参见 `CONTRIBUTING.md` 中的术语说明。

**验收流程是怎样的？**
Agent 的结果会作为评论发布并停留在待验收。接受即可完成，或评论说明需要修改并附上截图：在待验收中发送评论会让任务回到待办，开启自动运行时已分配的 Agent 会在同一会话中再次启动。Agent 运行期间发送的评论会排队并按顺序执行。运行由你点击「启动」开始，或在任务开启自动运行时自动开始。

## 许可证与致谢

- 架构灵感来自 MIT 许可的 [litebuddy](https://github.com/warm3snow/litebuddy)。详见 `THIRD_PARTY_NOTICES.md`。
- Litecode 采用 MIT 许可证发布。详见 `LICENSE`。
