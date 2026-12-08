<div align="center">

# Buddy

**A Personal AI Agent for Everyday Work — Hand over a task, get the finished result**

[简体中文](./README.md) · English

[![Electron](https://img.shields.io/badge/Electron-43.1-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-PolyForm--Noncommercial--1.0.0-orange.svg)](./LICENSE)

</div>

---

## Table of Contents

- [Why I Built Buddy](#why-i-built-buddy)
- [How It Feels to Use](#how-it-feels-to-use)
- [What Buddy Helps With](#what-buddy-helps-with)
- [Repository Layout](#repository-layout)
- [Running from Source](#running-from-source)
- [Where Things Stand](#where-things-stand)
- [What's Next](#whats-next)
- [Friendly Links](#friendly-links)
- [Contributing & License](#contributing--license)

---

## Why I Built Buddy

Most AI agents today still look and feel like they were built exclusively for software engineers—screens full of code blocks, terminal commands, and endless step-by-step tool logs that everyday users neither understand nor care to read.

For most people, what they actually want from an AI assistant is simple:

> **Let me explain what I need done in plain language, handle it in the background, and hand me the finished result when it's ready—without making me babysit every intermediate step.**

That is why I built **Buddy** as a **Personal Agent** desktop application:

- **Made for everyday work, not coding**: Focused on pulling information together, turning rough notes into Word documents, spreadsheets, slides, or PDFs, managing recurring reminders, and handling routine web or app errands.
- **Quiet execution, clear deliverables**: You talk to Buddy like you would to an assistant. It handles research, formatting, and checks quietly in the background—and only interrupts when it genuinely needs your confirmation or a quick login scan.
- **Always by your side**: Alongside the main workspace, a small polar-bear desktop companion (**Buddy**) stays in the corner of your screen, reacting gently when work starts, progresses, and finishes.

---

## How It Feels to Use

```mermaid
flowchart LR
    A["Describe what you need in plain words"] --> B["Buddy handles it in the background"]
    B -->|"Most of the time"| C["No noisy step logs — just the finished deliverable when ready"]
    B -->|"Only when sign-in or approval is needed"| D["Shows a clear preview & one-click confirmation, then wraps up"]
```

- **Chat and task handoff in one place**: Quick questions get instant replies; heavier multi-step errands run quietly in the background while you keep moving or chat about something else.
- **Results you can actually open**: Created `.docx`, `.xlsx`, `.pptx`, `.pdf`, Markdown, and images appear as clean previewable deliverables right inside the conversation—no digging through workspace folders or parsing raw execution traces.
- **Remembers how you like to work**: Over time, Buddy remembers your preferred name, reply tone, level of detail, and recurring preferences so you don't repeat yourself.

---

## What Buddy Helps With

### 1. Everyday Documents & Clean Deliverables
- Synthesize scattered notes, meeting takeaways, or web findings into structured reports, briefs, or action lists.
- Generate and preview **Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), PDF, Markdown, and images** directly inside the app.
- Built-in offline text recognition (OCR) lets Buddy read screenshots and image attachments right away.

### 2. Schedules, Reminders & Digests
- Set one-time reminders or daily, weekday, weekly, and monthly routines in natural language or through a clean visual planner.
- Completed schedules stay neatly collapsed by default in the "All" list, and run history pops open lightly without stretching cards across the page.

### 3. Hands-Free Web & Desktop Errands
- When a task needs web research or interaction inside a browser/desktop app, Buddy takes care of it—and shares a clean visual preview card if you need to scan a QR code or confirm an action.
- Connect optional tool capabilities and bundled document/media skill packs as needed.

### 4. Reachable from Your Daily Messaging Apps
- Optionally connect **Feishu, DingTalk, WeCom, Slack, Telegram, or GitHub** so you can send a request from chat apps you already use and find the finished result waiting in Buddy.

### 5. Thoughtful Onboarding & Desktop Companion
- **4-Step Onboarding**: Walks through your name and communication style, model connection (with built-in **Wordless** preset and direct registration link, alongside 40+ providers such as OpenAI, Anthropic, Google, DeepSeek, Moonshot, and OpenRouter), typography/themes/scaling, and desktop companion settings.
- **Desktop Companion (Buddy)**: Tracks smoothly alongside the main window when anchored inside, drags freely onto any monitor, and tucks neatly onto the left or right window/screen edge when you click peek.

---

## Repository Layout

> **Note**: Git lives at the root directory (`OPC/`), while the Electron and React application workspace sits inside [`./opc-platform/`](./opc-platform).

```text
OPC/
├── LICENSE                           # PolyForm Noncommercial License 1.0.0
├── README.md                         # Simplified Chinese README
├── README.en.md                      # This file (English)
└── opc-platform/                     # Electron + React desktop workspace
    ├── apps/
    │   ├── main/src/                 # Electron main process (chat, background tasks, memory, models, channels, OCR, buddy, etc.)
    │   └── renderer/src/             # React 19 UI (chat, onboarding, schedules, doc preview, settings, buddy overlay)
    ├── packages/
    │   └── shared/                   # Shared types, IPC contracts, and pure helpers
    ├── resources/
    │   ├── skills/                   # Bundled general skills
    │   └── skill-packs/              # Office processing & conversion skill packs (Word / Excel / PPT / PDF)
    ├── scripts/                      # Build helper scripts (proxy detection & OCR asset sync)
    ├── build/                        # Application icons and macOS entitlements
    ├── docs/                         # Supplemental technical notes
    ├── package.json                  # Workspace scripts & dependencies
    └── README.md                     # Detailed internal engineering & milestone log (Chinese)
```

---

## Running from Source

If you want to run Buddy from source or contribute to the codebase:

### Prerequisites

- **Node.js**: `>= 22.19.0`
- **pnpm**: `10.x` (`packageManager` is set to `pnpm@10.15.0`)
- **Native C++ Build Toolchain** (used when rebuilding `better-sqlite3` for Electron):
  - **Windows**: Visual Studio Build Tools ("Desktop development with C++") & Python
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`)
  - **Linux**: `build-essential`, `python3`, `make`

### Clone & Launch

```bash
# 1. Clone the repository
git clone https://github.com/Austin-Patrician/OPC.git

# 2. Enter the application workspace
cd OPC/opc-platform

# 3. Install dependencies (postinstall rebuilds native addons and checks/fetches ~45 MB OCR assets if needed)
pnpm install

# 4. Start development mode
pnpm dev
```

### Useful Scripts (run inside `OPC/opc-platform/`)

```bash
pnpm dev           # Start Electron + Vite in dev mode (main auto-reload + renderer HMR)
pnpm build         # Build production bundles in out/{main,preload,renderer}
pnpm start         # Preview the built Electron app
pnpm ocr:assets    # Manually fetch or verify offline OCR assets
pnpm pack:mac      # Package unsigned macOS arm64 .app
pnpm dist:mac      # Package unsigned macOS dmg
pnpm typecheck     # Run tsc --noEmit across packages
pnpm lint          # Run ESLint across workspace (--max-warnings 0)
pnpm test          # Run Vitest unit tests
```

---

## Where Things Stand

Buddy is currently at evolving quickly:

- Core everyday chat, background execution, deliverable previews, model/gateway setup, memory, schedules, messaging channels, and the Buddy desktop overlay are working and usable today.
- A few practical notes: Buddy runs as an Electron desktop app and requires your own model provider API key or sign-in (or an account on the pre-configured **Wordless** preset). Signed/notarized installers across Windows/macOS and physical-host Linux sandboxing verification are still works in progress.

---

## What's Next

- [ ] Keep stripping away developer-only clutter in the UI so non-technical users see outcomes first
- [ ] Ship signed installers for Windows and macOS so anyone can install with one click
- [ ] Add more everyday productivity templates and ready-to-use workflows
- [x] Add the root noncommercial license file ([`LICENSE`](./LICENSE), PolyForm-Noncommercial-1.0.0)

---

## Friendly Links

- **[LINUX DO](https://linux.do/)** — A sincere, friendly, united, and professional tech community. Much of Buddy's feedback and many suggestions came from LINUX DO — thank you to everyone in the community.

---

## Contributing & License

If you agree that AI assistants should adapt to ordinary people instead of expecting everyone to think like a programmer, issues, workflow ideas, and PRs are always welcome:

1. Fork the repository and create your branch
2. Run local checks inside `OPC/opc-platform/`:
   ```bash
   pnpm lint
   pnpm typecheck
   pnpm test
   ```
3. Open a Pull Request describing the scenario or improvement

**Docs & License**:
- Deeper engineering notes live in [`opc-platform/README.md`](./opc-platform/README.md) and [`opc-platform/docs/ocr.md`](./opc-platform/docs/ocr.md).
- Licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** ([`PolyForm-Noncommercial-1.0.0`](https://polyformproject.org/licenses/noncommercial/1.0.0)):
  - **Free for noncommercial use**: Personal use, research, learning, hobby projects, educational/public research institutions, and other noncommercial purposes are free to use, modify, and redistribute (provided the license text or URL and required notices are preserved).
  - **Commercial use requires authorization**: Commercial use, distribution, integration, or commercial service offerings are not covered by this license. Please open an issue or contact the maintainer for a separate commercial license ([`opc-platform/package.json`](./opc-platform/package.json) keeps `"private": true` to prevent accidental npm publishing).
