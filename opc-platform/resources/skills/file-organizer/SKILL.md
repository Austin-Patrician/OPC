---
name: file-organizer
title: 桌面与下载文件整理
summary: 智能盘点混乱的桌面、下载文件夹或资料包，识别重复文件与“终稿_改2”杂乱命名，先出整理对照清单再安全归档。
category: work
description: >
  Organize messy Desktop, Downloads, or project folders by classifying documents, spreadsheets,
  images, installers, and archives, detecting duplicate files via SHA-256 hash, and previewing a
  dry-run folder plan before moving anything.
  当用户说“桌面太乱了”“帮我整理下载文件夹”“找找文件夹里有没有重复文件”“把这些文件按分类归档好”时使用。
license: Apache-2.0
---

# 桌面与下载文件整理（`file-organizer`）

针对普通上班族最头疼的 **「下载文件夹全是安装包与微信图片、桌面一堆“新建文件夹”和“合同最终版_改3”」** 问题：先只读盘点与算哈希查重，**展示清晰的「整理前后对比清单」**，等用户拍板后才按目标分类移动，并把重复文件集中放进 `_待确认重复文件/`（绝不替用户直接删除原件）。

## 安全红线

1. **必须先出预览清单（Dry-Run），严禁先斩后奏**：整理前绝不擅自重命名、移动或删除本机桌面/下载里的任何文件。
2. **禁止进入项目仓库与系统目录**：跳过隐藏目录（`.git`、`.svn`、`.DS_Store`、`node_modules`），严禁整理驱动器根目录、Windows 系统目录或应用安装目录。
3. **重复文件只隔离、不自动删**：确认发现完全一致的重复文件时，建议集中挪到目标目录下的 `_待确认重复文件/`（或列出路径供用户自选保留哪个）。
4. **统一跨平台内核沙箱边界**：
   - **工作区内文件**（用户上传到当前会话 `./inputs/` 的文件）：经用户确认后可直接分类归档到 `./output/` 并交付打包；
   - **本机桌面 / 下载等工作区外目录（Windows / macOS / Linux 一致）**：受操作系统级写隔离沙箱保护，执行体仅可只读盘点、不能直接改写工作区外目录；生成清晰可复核的搬移脚本（Windows 输出 `./output/organize_folder.ps1`，macOS / Linux 输出 `./output/organize_folder.sh`）并在回复里提供一键复制执行命令。

## 标准工作流

### 第一步：只读盘点目标目录

运行只读盘点脚本 `scripts/audit_folder.py`（纯 Python 标准库）：

```bash
mkdir -p ./work ./output
"${OPC_OFFICE_PYTHON:-python3}" "${SKILL_DIR}/scripts/audit_folder.py" "<目标目录，默认 ~/Downloads 或 ./inputs>" --json-out ./work/audit.json --md-out ./output/organize-plan.md
```

（Windows PowerShell 下将解释器换为 `$py = if ($env:OPC_OFFICE_PYTHON) { $env:OPC_OFFICE_PYTHON } else { "python" }`）。

### 第二步：用大白话展示「整理前 → 整理后」建议方案

读取 `./work/audit.json` 与 `./output/organize-plan.md`，按以下**普通人最直观的 6 类结构**向用户汇报（可根据文件实际情况微调成按月份或按项目）：

- `01_文档与合同/`（`.pdf` `.doc` `.docx` `.txt` `.md`）
- `02_表格与报销/`（`.xls` `.xlsx` `.csv`）
- `03_演示文稿/`（`.ppt` `.pptx` `.key`）
- `04_图片与截图/`（`.png` `.jpg` `.jpeg` `.webp` `.heic`）
- `05_安装包与压缩包/`（`.exe` `.msi` `.dmg` `.pkg` `.zip` `.rar` `.7z`，顺便标出超过 30 天的旧安装包）
- `_待确认重复文件/`（SHA-256 完全一致的多余副本，保留最新或名称最规范的一份在原分类）

### 第三步：汇总确认后执行或导出脚本

向用户列出：
1. 当前文件总数、总占用、**发现几组完全一样的重复文件（可省多少 MB/GB）**；
2. 拟创建的目录结构与归类规则（例如“是否顺便把老旧安装包单独挑出来”“文件名里保留原名还是加 `YYYY-MM_` 前缀”）；
3. 待用户回复确认方案后，若为工作区内附件则直接归档到 `./output/`；若为本机桌面/下载目录，则导出对应平台可复核脚本（Windows `.ps1` / macOS & Linux `.sh`）供用户一键执行。
