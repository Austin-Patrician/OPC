---
name: storage-analyzer
title: C盘与电脑空间清理助手
summary: 只读扫描 C 盘、微信/QQ 缓存、桌面与下载区占用，生成红绿灯可视化报告，并在用户确认后安全移入回收站。
category: work
description: >
  Cross-platform read-only disk analyzer and safe C-drive cleanup helper for everyday office users.
  Scans WeChat/QQ/DingTalk caches, Downloads, Desktop, Recycle Bin, temp folders, and system usage,
  generates an interactive traffic-light HTML report, and executes reversible Recycle Bin cleanup on
  Windows only after explicit user confirmation.
  当用户说“C盘满了”“电脑卡了”“微信占太多空间”“帮我看看什么最占硬盘”“清理电脑垃圾”或要求分析磁盘空间时使用。
license: MIT
---

# C盘与电脑空间清理助手（`storage-analyzer`）

面向普通电脑用户做**安全、看得懂、零误删风险**的磁盘体检：先只读扫描并生成红绿灯（🟢/🟡/🔴）可视化报告 `./output/storage-report.html`，帮用户看清到底是**微信/QQ/钉钉文件、下载文件夹安装包、浏览器缓存**还是系统更新在占地方；只有当 Windows 用户在对话中明确确认要清理的 🟢 绿灯安全项并通过 Buddy 审批后，才将目标移入回收站。

## 安全红线（绝对遵守）

1. **只读扫描先行**：第一步永远只跑只读扫描与生成静态报告，**禁止擅自删除或移动任何本机文件**。
2. **禁止后台起端口**：严禁启动任何 `127.0.0.1` HTTP 服务或弹窗开外部服务端。报告统一输出为工作区相对路径 `./output/storage-report.html`（桌面与手机端均可在对话内直接预览）。
3. **系统禁区绝不手删**：
   - Windows：`C:\Windows\WinSxS`、`hiberfil.sys`、`pagefile.sys`、`C:\Program Files`、`%USERPROFILE%\AppData\Roaming\Buddy` 等一律不上绿灯，**禁止建议或执行 `rm`/`del` 强删**。
   - 聊天软件与文档目录：`WeChat Files`、`WXWork`、`Tencent Files`、`DingTalk`、`桌面`、`下载` 多含个人重要文件与聊天记录，一律标为 **🟡 需您判断**，并优先提示去微信/钉钉设置里的「存储空间管理」或按路径自行挑着删。
4. **跨平台执行边界**：
   - **Windows（方案 A · 二次确认 + 可逆回收站）**：当且仅当用户明确点名要清理报告里的某几项 🟢 安全项目后，才通过 `scripts/safe_trash_win.py --dry-run` 预览清单，再传 `--confirm` 触发 Buddy 确认卡并送入 Windows 回收站（可找回），绝不硬删。
   - **macOS / Linux**：受沙箱只读边界约束，始终保持**纯只读诊断 + 可一键复制终端命令**，在报告和回复里把命令写清楚让用户自主粘贴执行。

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
   - 如果是 **Windows**：直接问用户：“上面这几项 🟢 **绿灯安全缓存/临时文件**（合计约 XX GB）都可以安全清，**需不需要我现在帮你先移进回收站？** 需要的话告诉我清理哪几项（或说‘全清绿灯项’）。”
   - 如果是 **macOS / Linux**：说明报告里已附好每项的终端清理命令与访达位置，可直接点击复制或按需处理。

### 第四步（仅 Windows · 用户明确二次确认后）：送入回收站

当用户明确点名确认清理某几项 🟢 绿灯项后，先运行 `--dry-run` 校验所有待处理路径均在允许范围且非系统禁区，再执行 `--confirm`（通过 Buddy 审批卡放行后调用 `SHFileOperationW(FOF_ALLOWUNDO)` 移入回收站）：

```powershell
$py = if ($env:OPC_OFFICE_PYTHON) { $env:OPC_OFFICE_PYTHON } else { "python" }
& $py "${SKILL_DIR}\scripts\safe_trash_win.py" --dry-run "<路径1>" "<路径2>"
& $py "${SKILL_DIR}\scripts\safe_trash_win.py" --confirm "<路径1>" "<路径2>"
```

执行完成后，提醒用户：**已安全移入 Windows 回收站**，确认电脑运行几天没异常后，右键清空回收站即可彻底释放空间。
