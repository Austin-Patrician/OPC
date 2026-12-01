---
name: skill-creator
description: Create or update reusable Buddy skills from a workflow, example, or existing skill. 用于把工作流程做成 Buddy 技能、更新已有自定义技能，或按要求起草 SKILL.md。
license: Apache-2.0
---

# Skill Creator

Buddy uses its task workspace and native tools to author, validate, and install skills. This adaptation of [OpenAI's Skill Creator](https://github.com/openai/skills/tree/main/skills/.system/skill-creator) is distributed under the Apache 2.0 license in `LICENSE.txt`.

## Design the skill

- Identify the workflow, the requests that should trigger it, and the result it should produce. Ask a focused question if an important decision cannot be made from the request and available examples.
- Write a short, distinguishable description that says what the skill does and when to use it. The description is available during selection. Keep the workflow and its essential constraints in the body.
- Include guidance that changes decisions or improves execution. Give the agent discretion when several approaches work, and spell out steps and checks when the workflow needs a specific order or has concrete failure modes.
- Use relative links from `SKILL.md` to any resources. Use `references/` for details loaded as needed, `scripts/` for repeatable operations, and `assets/` for templates and other files used in the output. Include resources only when the workflow needs them.

## Create or update in Buddy

1. For a new skill, choose a name with lowercase letters, digits, and single hyphens between segments, up to 64 characters. Write a separate directory in the current task workspace, for example `work/skills/<name>/`. Include `SKILL.md` with YAML frontmatter containing `name` and a non-empty `description`, followed by the instructions. Add the finished resources in the same directory. The installer accepts up to 1,000 files and directories totaling 64 MiB, with up to 256 KiB for `SKILL.md`.
2. If the user explicitly asks to update an existing custom skill, call `prepare_skill_update` with its name. Edit the returned `sourceDir` in the task workspace and keep its `baseRevision`. Preserve resources the requested changes still use and keep the same name.
3. Check that the directions can be followed on a representative request, links resolve within the skill, placeholders are filled, and any scripts can run with the documented inputs and required permissions.
4. For creation, call `save_skill` with the name, the workspace-relative directory, and `mode: "create"`. For an explicit update, pass `mode: "update"` and the `baseRevision` from step 2. Creation starts enabled. Updates preserve the existing setting. If the user asks only for a draft, return the workspace path after step 3.
5. Report installation only after `save_skill` succeeds. If a name is taken, keep the draft and resolve the name with the user. If the tool reports a revision conflict, reload the current version and reapply the requested edits. If validation fails, fix the draft and retry.
