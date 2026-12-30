---
name: storage-analyzer
title: C盘与电脑空间清理助手
summary: 只读扫描 C 盘、微信/QQ 缓存、桌面与下载区占用，生成红绿灯可视化报告与可复核清理脚本。
category: work
description: >
  Cross-platform read-only disk analyzer and safe C-drive cleanup helper for everyday office users.
  Scans WeChat/QQ/DingTalk caches, Downloads, Desktop, Recycle Bin, temp folders, and system usage,
  generates an interactive traffic-light HTML report, and exports user-reviewable cleanup commands/scripts
  (PowerShell Recycle Bin script on Windows, shell commands on macOS/Linux) without modifying files outside the workspace.
  当用户说“C盘满了”“电脑卡了”“微信占太多空间”“帮我看看什么最占硬盘”“清理电脑垃圾”或要求分析磁盘空间时使用。
license: MIT
---

# C盘与电脑空间清理助手（`storage-analyzer`）

面向普通电脑用户做**安全、看得懂、零误删风险**的磁盘体检：只读扫描并生成红绿灯（🟢/🟡/🔴）可视化报告 `./output/storage-report.html`，帮用户看清到底是**微信/QQ/钉钉文件、下载文件夹安装包、浏览器缓存**还是系统更新在占地方；全平台（Windows / macOS / Linux）均运行在系统级写隔离沙箱内，执行体绝不直接删除或修改工作区外文件，而是把可复核的清理命令或回收站脚本导出到 `./output/` 交由用户确认后自行执行。

## 安全红线（绝对遵守）

1. **只读扫描先行**：第一步永远只跑只读扫描与生成静态报告，**禁止擅自删除或移动任何本机文件**。
2. **禁止后台起端口**：严禁启动任何 `127.0.0.1` HTTP 服务或弹窗开外部服务端。报告统一输出为工作区相对路径 `./output/storage-report.html`（桌面与手机端均可在对话内直接预览）。
3. **系统禁区绝不手删**：
   - Windows：`C:\Windows\WinSxS`、`hiberfil.sys`、`pagefile.sys`、`C:\Program Files`、`%USERPROFILE%\AppData\Roaming\Buddy` 等一律不上绿灯，**禁止建议或执行 `rm`/`del` 强删**。
   - 聊天软件与文档目录：`WeChat Files`、`WXWork`、`Tencent Files`、`DingTalk`、`桌面`、`下载` 多含个人重要文件与聊天记录，一律标为 **🟡 需您判断**，并优先提示去微信/钉钉设置里的「存储空间管理」或按路径自行挑着删。
4. **全平台统一内核只读边界**：
   - **Windows / macOS / Linux**：系统级写隔离沙箱强制禁止修改当前任务工作区之外的任何路径，始终保持**纯只读诊断 + 可复核清理方案**；当用户明确点名需要清理 🟢 绿灯安全项目时，在工作区 `./output/` 下导出清晰的清理脚本（Windows 导出调用可逆回收站的 PowerShell 脚本 `./output/cleanup_recycle_bin.ps1`，macOS / Linux 提供可复制终端命令）供用户在本地终端复核并运行，绝不越界硬删。

## 标准工作流

> 下面示例里的 `${SKILL_DIR}` 为 `read_skill` 末尾提示的技能真实目录路径；运行 Python 时优先使用 `"${OPC_OFFICE_PYTHON:-python3}"`（Windows PowerShell 优先使用 `$env:OPC_OFFICE_PYTHON`，若未设置再试 `py -3` / `python`）。

### 第一步：只读扫描全盘占用

1. 在任务工作区准备 `./work/`，运行只读扫盘脚本导出 JSON：
   - macOS / Linux / Git Bash：
     ```bash
     mkdir -p ./work ./output
     "${OPC_OFFICE_PYTHON:-python3}" "${SKILL_DIR}/scripts/scan.py" --json-out ./work/scan.json
     ```
   - Windows（若 `bash` 不可用或使用 PowerShell 时）：先检测 `$env:OPC_OFFICE_PYTHON`，再运行：
     ```powershell
     New-Item -ItemType Directory -Force -Path ./work, ./output | Out-Null
     $py = if ($env:OPC_OFFICE_PYTHON) { $env:OPC_OFFICE_PYTHON } else { "python" }
     & $py "${SKILL_DIR}\scripts\scan.py" --json-out ./work/scan.json
     ```
2. 按当前操作系统按需用 `read` 读取对应的参考布局文档，避免误判目录含义：
   - Windows 读 `references/windows.md`
   - macOS 读 `references/macos.md`
   - Linux 读 `references/linux.md`
3. 遇到占比异常大但名称看不懂的目录（例如神秘 UUID 文件夹、`Downloads` 里散落的大文件），只能用只读列举（`ls` / `Get-ChildItem -Force`）看清里面是什么再下结论，**不要猜**；同时注意检查符号链接与 Windows Junction 联接点，防止把“快捷映射”当实体体积。

### 第二步：用普通人听得懂的话分级并生成 HTML 报告

把 `./work/scan.json` 整理成分析结果 `./work/analysis.json`（Schema 见 `scripts/build_report.py` 头部注释）：

- **🟢 可自动清理（纯缓存/安装包/临时垃圾）**：浏览器缓存、系统临时目录 `Temp`、确认过时的 `.exe`/`.dmg`/`.msi` 安装包、已不再用的构建或包管理器缓存。每一项必须写清**清理前要不要先关微信/浏览器等进程**，以及普通人能理解的效果。
- **🟡 需您自己判断（含个人数据/聊天文件）**：`WeChat Files`（微信接收的视频与图片原图）、`WXWork`（企业微信）、`Tencent Files`、`DingTalk`、`Downloads`、`Desktop`、回收站。写清楚“里面主要是什么 + 推荐在微信设置或文件夹里怎么安全删”。
- **🔴 谨慎清理 / 系统保留**：正在使用的软件本体（建议走“系统设置 → 应用卸载”，别直接拖删文件夹）、`WinSxS`、`hiberfil.sys`、系统“可清除空间”。

运行生成脚本导出到交付目录 `./output/storage-report.html`：

```bash
"${OPC_OFFICE_PYTHON:-python3}" "${SKILL_DIR}/scripts/build_report.py" ./work/analysis.json ./output/storage-report.html
```

### 第三步：在对话里给“一目了然”的大白话总结 + 等待确认

回复用户时控制在几段干货内（详细清单让用户点开生成的 HTML 报告查看）：
1. **先报核心数字**：C 盘（或系统盘）一共多少 GB、还剩多少、主要被哪 **3~5 个大头**吃掉了（点出微信/下载/缓存的真实体积）。
2. **明确交互选择**：
   - 如果是 **Windows**：说明报告里已给出每项建议，并询问：“需要的话我可以按你勾选的 🟢 绿灯项帮你导出一个**只送进回收站（可随时还原）**的 PowerShell 清理脚本 `./output/cleanup_recycle_bin.ps1`，你在本地终端双击或粘贴运行即可。”
   - 如果是 **macOS / Linux**：说明报告里已附好每项的终端清理命令与访达位置，可直接点击复制或按需处理。

### 第四步（仅 Windows · 用户需要清理脚本时）：导出可逆回收站 PowerShell 脚本

受 Windows 内核写隔离沙箱保护，执行体不能也不应直接修改工作区外文件。当用户明确点名需要清理某几项 🟢 绿灯项后，可先运行 `scripts/safe_trash_win.py --dry-run "<路径1>" "<路径2>"` 校验所有待处理路径均非系统禁区，再在 `./output/cleanup_recycle_bin.ps1` 生成使用 `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(..., 'SendToRecycleBin')` / `DeleteFile(..., 'SendToRecycleBin')` 的可读脚本（并调用 `publish_artifact` 发布），指引用户在本地 PowerShell 复核后执行，确认无异常再清空回收站。
