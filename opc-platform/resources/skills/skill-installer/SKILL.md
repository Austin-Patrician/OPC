---
name: skill-installer
title: 技能安装器
summary: 从 GitHub、skills.sh、URL 或本地目录/压缩包安装外部技能到 Buddy 技能列表，安装后自动启用。
category: creative
description: >
  Browse curated Agent Skills and install external skills into Buddy's skill library from GitHub
  repositories, skills.sh links, raw SKILL.md URLs, local folders, or ZIP archives. Installed
  skills are saved directly into Buddy and enabled by default.
  用于帮用户查找、浏览并安装各种外部技能到 Buddy 项目内，安装后自动显示在技能列表并默认启用。
license: Apache-2.0
---

# Skill Installer

Use Buddy's native skill installer tools (`list_installable_skills` and `install_skill`) to discover and install external skills directly into Buddy's skill library.

## Mandatory Storage Rule

- **Always install into Buddy via `install_skill`.** Installed skills are atomically stored inside Buddy's managed library (`<userData>/skills-custom/`), immediately appear in Buddy's **技能列表 (Skills list)**, and are **enabled by default**.
- **Never** run external CLI installers (`npx skills add`, `clawhub`, etc.) or copy skills into `~/.agents/skills`, `~/.claude/skills`, or `~/.codex/skills` — Buddy intentionally ignores external home-directory skill folders, so skills placed there will not appear in Buddy.

## Workflow 1 — Browse or Search Available Skills

When the user asks what skills are available, wants recommendations from curated repos, or shares a multi-skill repository without naming a specific skill:

1. Call `list_installable_skills`:
   - Omit `source` (or pass `source: "curated"`) to browse Buddy's default curated catalogs (`openai/skills` and `anthropics/skills`).
   - Pass `source: "netease"` when the user asks for NetEase Cloud Music (`网易云音乐`) official skills (`NetEase/skills`). Note upfront that those skills require Node.js 18+, `@music163/ncm-cli`, and a personal API Key (`appId` + `privateKey`) from NetEase Cloud Music Open Platform.
   - Or pass a specific repository/URL in `source` (e.g. `anthropics/skills`, `https://github.com/owner/repo`, `https://skills.sh/owner/repo`) and an optional `query` keyword.
2. Summarize the discovered skills clearly (name, description, and whether already installed in Buddy) and ask which one(s) the user wants installed if they did not specify.

## Workflow 2 — Install a Skill into Buddy

When the user asks to install one or more skills:

1. Call `install_skill` with the user's `source`:
   - **GitHub repository or subfolder**: `https://github.com/<owner>/<repo>`, `https://github.com/<owner>/<repo>/tree/<ref>/<subpath>`, `<owner>/<repo>`, or `<owner>/<repo>@<skill>`.
   - **`skills.sh` link**: `https://skills.sh/<owner>/<repo>/<skill>`.
   - **Direct `SKILL.md` / archive URL**: `https://raw.githubusercontent.com/.../SKILL.md`, `https://.../skill.zip`, or `https://.../skill.tar.gz`.
   - **Local workspace directory or archive**: workspace-relative path such as `work/my-skill` or `uploads/my-skill.zip`.
   - Pass `skill` or `path` when selecting a specific skill inside a multi-skill repository.
   - Pass `name` if renaming is needed (for example, to resolve a conflict with a built-in skill name).
2. Handle multi-skill or conflict responses cleanly:
   - If `install_skill` reports multiple candidate skills in the repository, show the candidates and install the one(s) the user chooses (or call `install_skill` for each requested skill).
   - If a custom skill with the same name is already installed, confirm with the user before retrying with `overwrite: true` (or choose a different `name`).
   - If a name conflicts with a built-in Buddy skill, suggest an alternative slug and install with `name`.
3. Confirm completion **only after `install_skill` succeeds**:
   - Report the installed skill name, confirm it has been added to Buddy's **技能列表 (Skills list)** and is **enabled by default (已启用)**, and let the user know it is ready to use right away without restarting Buddy.
