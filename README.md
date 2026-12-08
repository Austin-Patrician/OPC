<div align="center">

# Buddy

**你的个人 AI 助手（Personal Agent）—— 只管交代任务，做好了直接把结果交给你**

简体中文 · [English](./README.en.md)

[![Electron](https://img.shields.io/badge/Electron-43.1-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-PolyForm--Noncommercial--1.0.0-orange.svg)](./LICENSE)

</div>

---

## 目录

- [我为什么想做 Buddy](#我为什么想做-buddy)
- [用起来是什么体验](#用起来是什么体验)
- [Buddy 能帮你做什么](#buddy-能帮你做什么)
- [仓库说明与项目结构](#仓库说明与项目结构)
- [从源码运行与开发](#从源码运行与开发)
- [目前做到哪一步](#目前做到哪一步)
- [接下来想做的事](#接下来想做的事)
- [友情链接](#友情链接)
- [参与贡献与许可证](#参与贡献与许可证)

---

## 我为什么想做 Buddy

这几年见过了不少 AI Agent 工具，但用下来总觉得有一道很明显的门槛：它们大多数都是程序员根据自己的习惯设计出来的——界面里喜欢夹杂着代码块、终端命令、一长串工具调用日志等，对于平时不写代码的人来说看着很懵逼，也不太知道该怎么下手，很容易一下子就劝退普通用户使用AI。

但站回一个普通用户的角度，需求其实很朴素：

> **我不想学什么复杂的指令，也不想盯着屏幕看它中间折腾了多少步。我只想安排一件事，让 AI 去办，办完把能直接用的结果交到我手上就好。**

**Buddy** 就是围绕这个想法做的个人助手（Personal Agent）：

- **面向日常事务，而不是面向写代码**：重点解决整理资料、写文档/表格/PPT、处理附件、定好日常提醒与周报汇总、代查网页或跨应用整理信息这些每天都会遇到的事。
- **把执行过程藏在后面，把成品放在前面**：你可以像和助理微信聊天一样交代目标，过程中它自己查资料、整理格式、检查成果，不需要你一句句催；只有真正需要你扫码、登录或做关键选择时，才会弹出简单直观的确认卡片请你拍板。
- **开箱有伴随感**：除了主窗口，桌面角落还有一只叫 Buddy 的小北极熊桌宠，会在你忙其他工作时安安静静待在屏幕边上，事情做完了轻声提醒你回来收成品。

---

## 用起来是什么体验

```mermaid
flowchart LR
    A["用大白话交代一件事"] --> B["Buddy 在后台接手推进"]
    B -->|"绝大多数时候"| C["不拿中间过程打扰你，做好后直接把成品交给你"]
    B -->|"遇到需要扫码、登录或确认时"| D["给你看截图和简单选项，你点一下确认，它接着收尾"]
```

- **轻聊和派事都在同一个对话里**：简单问题直接回答；碰到耗时多、步骤繁琐的任务，它会悄悄在后台处理，你随时可以切去干别的事，或者直接问它其他问题。
- **结果直接能看能用**：生成的 Word、Excel、PPT、PDF、图片或总结会以成品卡片的形式呈现，点一下就能在应用内直接预览或保存到你想要的文件夹，不用翻找目录或看终端输出。
- **记住你的习惯**：用过几次之后，它会自动记住你喜欢的称呼、回答语气、详略习惯和常见事项，下次不用重复交代背景。

---

## Buddy 能帮你做什么

### 1. 日常办公与内容成品输出
- 把零散想法、会议纪要、多份网页或文档汇总成结构清晰的汇报、文案或行动清单。
- 支持直接生成和阅读 **Word（`.docx`）、Excel（`.xlsx`）、PPT（`.pptx`）、PDF、Markdown 与图片**，应用内内置多格式预览，所见即所得。
- 内置离线文字识别（OCR），截屏或图片里的文字不用专门传出去也能看懂并继续整理。

### 2. 定时计划与生活/工作提醒
- 用自然语言或可视化面板设定一次性提醒，或每天、工作日、每周、每月的固定任务（比如「每周五下午整理这周工作要点」）。
- 到点自动执行并把结果送回对话里；列表会把已结束的任务自动折叠收纳，历史执行记录点一下轻量浮出查看，界面保持清爽。

### 3. 像助理一样帮你操作网页与桌面
- 当任务需要去浏览器查信息或操作页面时，Buddy 可以替你去跑；遇到需要微信/网页扫码登录等关键步骤时，会直接把页面画面贴到对话里，扫码确认后继续推进。
- 还支持根据你的需要连接更多工具与技能包（Office 文档加工、浏览器、桌面辅助等）。

### 4. 在你常用的聊天工具里也能呼唤它
- 除了桌面应用本身，还可以按需接入 **飞书、钉钉、企业微信、Slack、Telegram、GitHub**，出门在外时在手机上发一句话，回来电脑上就能直接看到整理好的成品。

### 5. 桌面伙伴与零门槛上手
- **新手 4 步引导**：打开应用后会先带你确认称呼与沟通风格、接入模型服务（内置 **Wordless** 预设并支持官网快速注册，也支持直接填写你已有的 OpenAI、Anthropic、Google、DeepSeek、Moonshot 等 40+ 模型账号）、选定喜欢的界面字体与字号。
- **桌面伴侣 Buddy**：在应用里移动窗口时它会平稳跟随，也可以把它拖出窗口之外自由停靠在屏幕左右边缘探头收纳，点一下就能招呼出来查看状态。

---

## 仓库说明与项目结构

> Git 仓库初始化在当前根目录 `OPC/`，应用工程目录位于 [`./opc-platform/`](./opc-platform) 下。

```text
OPC/
├── LICENSE                           # PolyForm Noncommercial License 1.0.0 非商用许可协议
├── README.md                         # 本说明文档（简体中文）
├── README.en.md                      # 英文版说明文档（English）
└── opc-platform/                     # Buddy 桌面端应用工程
    ├── apps/
    │   ├── main/src/                 # Electron 主进程（会话调度、后台任务、记忆、模型、渠道、OCR、桌面伙伴等）
    │   └── renderer/src/             # React 19 桌面界面（对话、引导、日程、文档预览、设置与桌面伙伴浮窗）
    ├── packages/
    │   └── shared/                   # 共享类型与通信契约
    ├── resources/
    │   ├── skills/                   # 内置常用技能
    │   └── skill-packs/              # Office 文档处理与转换技能包（Word / Excel / PPT / PDF）
    ├── scripts/                      # 辅助脚本（如模型与识别资源拉取检查）
    ├── build/                        # 应用图标与打包配置资源
    ├── docs/                         # 补充工程文档
    ├── package.json                  # 应用脚本与依赖
    └── README.md                     # 内部工程模块与演进记录
```

---

## 从源码运行与开发

如果你是开发者，想从源码把 Buddy 跑起来或基于它做二次定制：

### 环境准备

- **Node.js**：`>= 22.19.0`
- **pnpm**：建议使用 `pnpm@10.x`（项目配置为 `pnpm@10.15.0`）
- **原生模块编译环境**（安装时会自动编译 `better-sqlite3` 等依赖）：
  - **Windows**：Visual Studio 生成工具（桌面 C++ 开发）与 Python
  - **macOS**：Xcode Command Line Tools（`xcode-select --install`）
  - **Linux**：`build-essential`、`python3`、`make`

### 拉取并启动

```bash
# 1. 克隆仓库
git clone https://github.com/Austin-Patrician/OPC.git

# 2. 进入应用工程目录
cd OPC/opc-platform

# 3. 安装依赖（首次安装会自动编译原生扩展，并按需校验/拉取约 45 MB 离线文字识别模型）
pnpm install

# 4. 启动本地开发模式
pnpm dev
```

### 常用脚本（在 `OPC/opc-platform/` 下执行）

```bash
pnpm dev           # 本地开发运行（支持主进程自动重启与界面热更新）
pnpm build         # 构建正式运行产物 out/{main,preload,renderer}
pnpm start         # 用构建产物启动预览
pnpm ocr:assets    # 手动拉取或校验离线识别资源
pnpm pack:mac      # 打包 macOS arm64 .app（未签名）
pnpm dist:mac      # 打包 macOS 安装镜像（未签名）
pnpm typecheck     # TypeScript 类型检查
pnpm lint          # ESLint 代码规范检查（--max-warnings 0）
pnpm test          # Vitest 单元测试
```

---

## 目前做到哪一步

Buddy 目前处于 ** 早期快速迭代阶段**：

- 日常对话、后台任务与成品交付、多模型/Wordless 接入、记忆整理、定时日程、文档预览、桌面伙伴以及主流办公渠道适配都已经跑通可用；
- 需要提前说明的是：目前它是一款**桌面软件**，需要自备模型服务 API Key 或对应账号授权（未内置免费额度）；Windows/macOS 已能本地开发与运行，全平台带签名的正式安装包以及 Linux 沙箱的完整真机验证还在继续完善中。

---

## 接下来想做的事

- [ ] 让界面再“少一点参数、多一点直接能用的结果”，继续精简普通用户不需要看到的内部状态
- [ ] 提供 Windows / macOS /Linux 开箱即用的正式签名安装包，降低安装门槛
- [ ] 打磨更多面向日常办公与信息整理的预设模板和技能场景
- [ ] 完善安卓端，支持远程控制的功能，目前已经完成了内网连接的功能
- [x] 补全并确定仓库根目录的非商用许可协议（[`LICENSE`](./LICENSE)，PolyForm-Noncommercial-1.0.0）

---

## 友情链接

- **[LINUX DO](https://linux.do/)** — 真诚、友善、团结、专业，共建你我引以为荣之社区。Buddy 的很多反馈和建议都来自这里，感谢佬友们。

---

## 参与贡献与许可证

如果你也赞同「AI 助手应该服务于普通人、而不是让普通人先学会像程序员一样操作工具」，欢迎通过 Issue 聊你的使用场景与吐槽，或者直接提 PR 一起完善它：

1. Fork 本仓库并创建你的修改分支
2. 在 `OPC/opc-platform/` 下完成修改后运行基础校验：
   ```bash
   pnpm lint
   pnpm typecheck
   pnpm test
   ```
3. 提交 Pull Request，说明你解决的场景或问题

**补充文档与许可证**：
- 详细工程模块演进见 [`opc-platform/README.md`](./opc-platform/README.md) 与 [`opc-platform/docs/ocr.md`](./opc-platform/docs/ocr.md)。
- 本项目采用 **[PolyForm Noncommercial License 1.0.0](./LICENSE)**（[`PolyForm-Noncommercial-1.0.0`](https://polyformproject.org/licenses/noncommercial/1.0.0)）授权：
  - **非商业场景可自由使用**：个人学习、研究测试、业余项目、教育/科研及公益机构等非商业用途均可免费使用、修改与分发（分发时需保留本协议文本或协议链接及声明）。
  - **商业用途需单独授权**：任何商业目的的使用、分发、集成或商业服务均不在本协议授权范围内；如需商业授权，请通过仓库 Issue 或联系维护者单独获取许可（[`opc-platform/package.json`](./opc-platform/package.json) 保留 `"private": true` 以防止误发布至 npm）。
