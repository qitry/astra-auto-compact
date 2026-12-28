# Astra Auto Compact

当 `gpt-6.3-astra` 返回 100 轮上限错误时，插件会在 Codex CLI 中自动执行一次 `/compact`，压缩成功后在原会话继续任务。一次用户提问可能产生多次模型回复，因此插件按实际报错触发。

## 安装

需要 Linux 或 macOS、Node.js 20 及以上版本、带本地后台服务的 Codex CLI。插件按 Codex CLI 0.180.0 的接口编写。`--no-daemon`、独立的 `codex exec` 和远程服务器不在支持范围内。

```bash
npx astra-auto-compact@latest install
```

重新打开 Codex，输入 `/hooks`，找到 `astra-auto-compact@astra-local` 的 `PostModelRequest`，查看并信任该钩子。用 `codex resume` 可以接着使用旧会话。更新时再次运行安装命令，并检查钩子的信任状态。

安装命令会将插件源存入 `$CODEX_HOME/plugin-sources/astra-auto-compact`。`CODEX_HOME` 默认为 `~/.codex`。如果已有同名的本地插件市场，请从原目录更新。

## 自动续接

插件只处理主会话中普通模型请求的 `session_turn_limit_exceeded` 错误及对应的中英文 100 轮上限提示。余额不足、请求频率限制、网络错误和用户取消不会触发压缩。

插件确认本轮最终失败、当前没有新任务后，请求原会话压缩。确认压缩完成且没有新的用户消息或排队消息后，自动发送以下内容：

> 刚才的任务因当前会话达到 100 轮模型回复上限而中断，Codex 已自动压缩上下文。请根据压缩摘要和用户最新要求，先核对已完成的工作、当前状态及未完成事项，再从中断处继续原任务。对于可能已执行的操作，请先确认结果，避免重复执行或覆盖已有修改。若任务已完成，请直接汇报结果。

如果压缩失败或被打断，插件不会发送续接提示。如果续接立即再次触发限额，插件会暂停该会话的自动恢复，等到有新的普通模型请求成功后再启用。此时可手动执行 `/compact`，再发送“继续”。

插件只连接 `$CODEX_HOME/app-server-control/app-server-control.sock`（默认在 `~/.codex` 下）。插件在 `PLUGIN_DATA` 中临时保存对应的会话和回合 ID，用来防止重复操作。无需额外的 API 密钥。

## 从 GitHub 或离线包安装

从源码安装时，先获取仓库和依赖：

```bash
git clone https://github.com/qitry/astra-auto-compact.git
cd astra-auto-compact
npm ci --prefix plugins/astra-auto-compact --ignore-scripts --no-audit --no-fund
```

也可以从 [GitHub Releases](https://github.com/qitry/astra-auto-compact/releases/latest) 下载附带 `ws` 的离线 ZIP，解压后进入包含 `.agents` 的目录，跳过上面三行。然后运行：

```bash
codex plugin marketplace add .
codex plugin add astra-auto-compact@astra-local
```

保留该目录作为本地插件源。安装后按上文启用。提示词位于 [post-model.cjs](https://github.com/qitry/astra-auto-compact/blob/main/plugins/astra-auto-compact/hooks/post-model.cjs) 的 `CONTINUE` 常量中。修改源码后重新安装插件，并检查 `/hooks` 中的信任状态。

## 停用或卸载

临时停用：在 `/hooks` 中禁用该钩子。完全卸载：

```bash
codex plugin remove astra-auto-compact@astra-local
codex plugin marketplace remove astra-local
```

## 接口资料

- [Codex 钩子及信任规则](https://learn.chatgpt.com/docs/hooks#review-and-trust-hooks)
- [插件中的钩子](https://developers.openai.com/codex/plugins/build#bundled-mcp-servers-and-lifecycle-hooks)
- [Codex 0.180.0 的模型请求事件](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/hooks/src/events/model_request.rs)
- [Codex 0.180.0 的线程压缩接口](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/app-server/src/request_processors/thread_processor.rs#L2805)

## 许可

项目源码按 [MIT + NO CLAUDE（MITNC-1.0）](https://github.com/qitry/astra-auto-compact/blob/main/LICENSE) 公开。该许可对 Anthropic 及相关方的使用和再分发有额外限制。随包提供的 [ws](https://github.com/websockets/ws) 保留其原有 MIT 许可证。
