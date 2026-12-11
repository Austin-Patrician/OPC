<div align="center">

# Buddy

**A Personal AI Agent for Everyday Work — Hand over a task, get the finished result**

[简体中文](./README.md) · English

[![Electron](https://img.shields.io/badge/Electron-43.1-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-PolyForm--Noncommercial--1.0.0-orange.svg)](./LICENSE)

<p>
  <a href="#real-world-cases">Real-World Cases</a> ·
  <a href="#product-tour">Product Tour</a> ·
  <a href="#what-buddy-helps-with">Capabilities</a> ·
  <a href="#running-from-source">Run from Source</a>
</p>

<br />

<p>
  <img src="./opc-platform/vedios/buddy_home.jpeg" alt="Buddy Desktop workspace and Buddy Mobile companion showcase" width="920" />
</p>
<p>
  <sub>Desktop workspace (clean conversation & structured tables with TSV copy / CSV export) · Buddy Mobile remote companion</sub>
</p>

</div>

---

## Table of Contents

- [Why I Built Buddy](#why-i-built-buddy)
- [How It Feels to Use](#how-it-feels-to-use)
- [Real-World Cases](#real-world-cases)
- [Product Tour](#product-tour)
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

- **Made for everyday work, not coding**: Focused on pulling information together, turning rough notes into Word documents, spreadsheets, slides, or PDFs, managing recurring reminders and monitors, and handling routine web or app errands.
- **Quiet execution, clear deliverables**: You talk to Buddy like you would to an assistant. It handles research, formatting, and checks quietly in the background—and only interrupts when it genuinely needs your confirmation or a quick login/payment scan.
- **Always by your side**: Alongside the main workspace, a small polar-bear desktop companion (**Buddy**) stays at the edge of your screen, reacting gently when work starts, progresses, and finishes.

---

## How It Feels to Use

```mermaid
flowchart LR
    A["Describe what you need in plain words"] --> B["Buddy handles it in the background"]
    B -->|"Most of the time"| C["No noisy step logs — just the finished deliverable when ready"]
    B -->|"Only when sign-in or approval is needed"| D["Shows a clear preview & one-click confirmation, then wraps up"]
```

- **Chat and task handoff in one place**: Quick questions get instant replies; heavier multi-step errands run quietly in the background while you keep moving or chat about something else.
- **Results you can actually open**: Created `.docx`, `.xlsx`, `.pptx`, `.pdf`, Markdown, images, and videos appear as clean inline deliverables and are automatically organized in your Library—no digging through workspace folders or parsing raw execution traces.
- **Remembers how you like to work**: With transparent, local Markdown-first memory (`USER.md`, `RULES.md`, `PLAYBOOK.md`, and topic notes), Buddy keeps track of your preferences and standing conventions without nagging repeats.

---

## Real-World Cases

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>1. Everyday Errand: Order Coffee & Surface Only the Payment QR</strong>
      <br />
      <sub>Ask in one sentence; Buddy picks the drink and applies coupons in the background (¥20 → -¥3.40 coupon → ¥16.60), then surfaces a clean WeChat Pay QR card for final scan confirmation—and cancels cleanly if you change your mind.</sub>
      <br /><br />
      <img src="./opc-platform/vedios/buddy_case_buy_coffee.jpg" alt="Luckin Coffee order flow with masked WeChat Pay QR confirmation card" width="100%" />
    </td>
    <td width="50%" valign="top">
      <strong>2. Visual Creation: Inline 3-View Character Turnaround Sheet</strong>
      <br />
      <sub>Generates a crisp 1536×1024 <code>front / side / back</code> character turnaround sheet straight into the chat thread, complete with follow-up options to extract color palettes or iterate on details.</sub>
      <br /><br />
      <img src="./opc-platform/vedios/buddy_case_generate_photo.png" alt="Three-view character turnaround generated inline in chat" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. AI Video Generation: Playable Text-to-Video Right Inside Chat</strong>
      <br />
      <sub>Turns a descriptive prompt into a verified 10-second 864×496 (24fps H.264) clip embedded directly inside an inline media player for instant playback.</sub>
      <br /><br />
      <img src="./opc-platform/vedios/buddy_case_generate_video.png" alt="AI text-to-video deliverable with embedded inline player" width="100%" />
    </td>
    <td width="50%" valign="top">
      <strong>4. Long-Form Deliverables: Built-In PDF Viewer & Reader</strong>
      <br />
      <sub>Compiles multi-day travel research into a formatted 32-page PDF guide with custom cover art, ready to browse page-by-page with thumbnails, zoom controls, and one-click export inside the app.</sub>
      <br /><br />
      <img src="./opc-platform/vedios/buddy_preview_pdf_media.png" alt="Built-in multi-page PDF previewer showing a 32-page travel guide" width="100%" />
    </td>
  </tr>
</table>

---

## Product Tour

### Schedules & Live Watchers

Configure one-time reminders or weekday/daily/weekly/monthly routines—such as weather-aware outfit tips tailored to your profile or daily vocabulary cards—with upcoming countdowns and collapsed completed items. The same view hosts **Live Watchers** for continuous HTTP, WebSocket, SSE, Webhook, local file, and supervised browser monitoring.

<div align="center">
  <img src="./opc-platform/vedios/buddy_schedules.png" alt="Buddy Schedules and Live Watchers overview" width="880" />
</div>

### Deliverable Library (`Files` & `Media`)

Every generated document, structured dataset, and visual asset from past conversations is automatically indexed by source task inside the **Library**, split cleanly between **Files** and a visual **Media** gallery.

<table>
  <tr>
    <td width="50%" valign="top">
      <div align="center"><sub><strong>Files (Reports, JSON & Research Documents)</strong></sub></div>
      <img src="./opc-platform/vedios/buddy_library_files.png" alt="Library Files view showing task-grouped outputs" width="100%" />
    </td>
    <td width="50%" valign="top">
      <div align="center"><sub><strong>Media (Generated Images, Maps & Visual Assets)</strong></sub></div>
      <img src="./opc-platform/vedios/buddy_library_media.png" alt="Library Media visual grid view" width="100%" />
    </td>
  </tr>
</table>

### Mobile Companion (`Buddy Mobile`)

With **Buddy Mobile** (`apps/mobile`, Capacitor Android) connected over LAN or our zero-knowledge end-to-end encrypted relay (`ECDH P-256 + AES-256-GCM`), you can chat, use voice input/read-aloud, trigger desktop tools, and browse your workspace deliverables from anywhere.

<div align="center">
<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="./opc-platform/vedios/buddy_phone_chat.jpg" alt="Buddy Mobile chat view with voice controls and desktop sync" width="270" />
      <br />
      <sub><strong>Mobile Chat</strong>: Voice, TTS read-aloud & live desktop handoff</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="./opc-platform/vedios/buddy_phone_library.jpg" alt="Buddy Mobile Files library view" width="270" />
      <br />
      <sub><strong>Mobile Library</strong>: Read desktop reports & notes on the go</sub>
    </td>
  </tr>
</table>
</div>

### Settings & Seasonal Themes

Structured preference categories cover appearance, memory & event routing, multi-modal model configuration, sandbox runtimes, skills & MCP extensions, messaging channels, and mobile pairing—complete with System/Light/Dark modes, UI scaling, typography choices, and **Smart Festival & Seasonal Themes**.

<div align="center">
  <img src="./opc-platform/vedios/buddy_settings.png" alt="Buddy Settings panel showcasing appearance, scale, typography, and seasonal themes" width="880" />
</div>

---

## What Buddy Helps With

### 1. Everyday Documents & Rich Deliverables
- Synthesize scattered notes, meeting takeaways, or web findings into structured reports, briefs, or action lists; copy inline tables directly as TSV or export as CSV.
- Generate and preview **Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), PDF, Markdown, images, and videos** inside the app.
- **Selection & Context-Menu Translation**: Highlight any Markdown passage in chat or document previews (or right-click) for instant streaming translation across 14 target languages—optionally backed by a dedicated lightweight translation model.
- Built-in offline OCR lets Buddy read screenshots and image attachments without sending them externally.

### 2. Schedules, Reminders & Live Watchers
- Create one-time reminders or daily, weekday, weekly, and monthly routines in natural language or through the visual planner.
- **Live Watchers** continuously track HTTP APIs, WebSockets, SSE streams, incoming Webhooks, local files, or supervised browser pages with edge/level evaluation, hysteresis, cooldowns, and automated follow-up analysis.

### 3. Hands-Free Web & Desktop Errands
- When a task needs web research or interaction inside a browser or desktop app, Buddy handles it autonomously—and shares a clear visual card whenever a human QR scan or confirmation is required.
- Extend capabilities with MCP servers and bundled skill packs (Office document processing, contract reading, travel planning, photo privacy masking, video production, and more).

### 4. Reachable from Your Daily Messaging Apps & Phone
- Optionally connect **Feishu / Lark, DingTalk, WeCom, Slack, Telegram, QQ Bot, or GitHub** so requests sent from external chats flow straight into your Buddy workspace.
- Pair **Buddy Mobile** over LAN or a self-hostable E2EE relay (`@opc/relay`) to stay connected away from your desk.

### 5. Thoughtful Onboarding, Transparent Memory & Companion
- **4-Step Onboarding**: Sets up your preferred name and communication style, model connection (built-in **Wordless** preset alongside 40+ providers including OpenAI, Anthropic, Google, DeepSeek, Moonshot, and OpenRouter), typography/themes/scaling, and desktop companion behavior.
- **Markdown-First Memory**: Your profile (`USER.md`), standing rules (`RULES.md`), pitfall playbook (`PLAYBOOK.md`), and topic notes live locally as editable Markdown files with automatic rollback snapshots.
- **Desktop Companion (Buddy)**: Moves smoothly alongside the main window, drags freely onto any monitor, tucks cleanly onto screen edges, and animates subtly as tasks start, progress, or complete.

---

## Repository Layout

> **Note**: Git lives at the root directory (`OPC/`), while the Electron, React, and Mobile workspace sits inside [`./opc-platform/`](./opc-platform).

```text
OPC/
├── LICENSE                           # PolyForm Noncommercial License 1.0.0
├── README.md                         # Simplified Chinese README
├── README.en.md                      # This file (English)
└── opc-platform/                     # Multi-package desktop & mobile workspace
    ├── apps/
    │   ├── main/src/                 # Electron main process (chat, tasks, memory, models, channels, realtime, OCR, buddy)
    │   ├── renderer/src/             # React 19 desktop UI (chat, selection translation, schedules, library, previews, settings)
    │   └── mobile/src/               # Buddy Mobile (Android / Capacitor client)
    ├── packages/
    │   ├── shared/                   # Shared domain models, IPC contracts, and pure utilities
    │   └── remote-protocol/          # E2EE framing & pairing protocol for Desktop ↔ Mobile
    ├── services/
    │   └── relay/                    # Zero-knowledge WebSocket relay (Docker self-hostable)
    ├── resources/
    │   ├── skills/                   # Bundled general skills (travel, contracts, meetings, media, privacy, etc.)
    │   └── skill-packs/              # Office processing & conversion skill packs (Word / Excel / PPT / PDF)
    ├── scripts/                      # Build & asset helpers (proxy detection, OCR assets, APK & icon scripts)
    ├── build/                        # Application icons and macOS entitlements
    ├── vedios/                       # Mascot source clips & README showcase screenshots
    └── package.json                  # Workspace scripts & dependencies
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
pnpm dist:win      # Package Windows NSIS installer
pnpm dist:linux    # Package Linux AppImage / deb / rpm
pnpm mobile:dev    # Start Buddy Mobile dev server
pnpm mobile:apk    # Build Android APK
pnpm typecheck     # Run tsc --noEmit across packages
pnpm lint          # Run ESLint across workspace (--max-warnings 0)
pnpm test          # Run Vitest unit tests
```

---

## Where Things Stand

Buddy is actively evolving at a rapid pace:

- Everyday chat, background execution, multi-format deliverable previews, the Deliverable Library, multi-model / Wordless setup, Markdown-first memory, Schedules & Live Watchers, selection translation, 7 messaging/collaboration channels (including QQ Bot), the Buddy desktop companion, and Buddy Mobile pairing are working today.
- Practical notes: Buddy runs as a local-first desktop app and requires your own model provider API key or sign-in (or an account on the pre-configured **Wordless** preset). Officially signed Windows/macOS installers and full physical-host Linux sandbox validation remain works in progress.

---

## What's Next

- [ ] Keep stripping away developer-only clutter in the UI so non-technical users see outcomes first
- [ ] Ship signed installers across Windows, macOS, and Linux so anyone can install with one click
- [ ] Add more everyday productivity templates and ready-to-use skill workflows
- [x] Ship LAN direct & zero-knowledge E2EE relay pairing for Buddy Mobile (see [`opc-platform/services/relay/README.md`](./opc-platform/services/relay/README.md))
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
- Zero-knowledge mobile relay deployment guide: [`opc-platform/services/relay/README.md`](./opc-platform/services/relay/README.md).
- Licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** ([`PolyForm-Noncommercial-1.0.0`](https://polyformproject.org/licenses/noncommercial/1.0.0)):
  - **Free for noncommercial use**: Personal use, research, learning, hobby projects, educational/public research institutions, and other noncommercial purposes are free to use, modify, and redistribute (provided the license text or URL and required notices are preserved).
  - **Commercial use requires authorization**: Commercial use, distribution, integration, or commercial service offerings are not covered by this license. Please open an issue or contact the maintainer for a separate commercial license ([`opc-platform/package.json`](./opc-platform/package.json) keeps `"private": true` to prevent accidental npm publishing).
