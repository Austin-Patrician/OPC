import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import type { PiSkillCatalog, SkillPackCatalogView } from '@opc/shared/ipc';
import i18n from '@/shared/i18n';
import { SkillsSection } from './SkillsSection';

const noop = () => {};

const mockPacks: SkillPackCatalogView = {
  generatedAt: 1,
  env: {
    id: 'office-python',
    state: 'ready',
    venvDir: '/tmp/venv',
    packages: [],
    installedPackages: {},
    sandboxBackend: 'windows-guarded',
    sandboxDetail: 'guarded',
  },
  packs: [
    {
      id: 'office-excel',
      name: 'office-excel',
      title: 'Excel 表格套件',
      description: '读写与重算 Excel 公式。',
      category: 'office',
      version: '1.0.0',
      envId: 'office-python',
      enabled: true,
      ready: true,
      commands: [],
      dir: '/tmp/office-excel',
      files: 3,
      promptTokens: 80,
    },
  ],
};

const mockSkills: PiSkillCatalog = {
  generatedAt: 1,
  roots: ['/tmp/skills'],
  entries: [
    {
      id: '/tmp/skills/meeting-notes/SKILL.md',
      name: 'meeting-notes',
      title: '会议纪要与行动项',
      summary: '将会议转写整理为结构化纪要。',
      category: 'work',
      description: 'meeting minutes',
      scope: 'bundled',
      dir: '/tmp/skills/meeting-notes',
      file: '/tmp/skills/meeting-notes/SKILL.md',
      files: 0,
      enabled: true,
      promptTokens: 60,
    },
    {
      id: '/tmp/skills/receipt-expense/SKILL.md',
      name: 'receipt-expense',
      title: '发票与报销单整理',
      summary: '识别电子发票并生成报销 Excel。',
      category: 'work',
      description: 'receipt expense',
      scope: 'bundled',
      dir: '/tmp/skills/receipt-expense',
      file: '/tmp/skills/receipt-expense/SKILL.md',
      files: 0,
      enabled: true,
      promptTokens: 65,
    },
    {
      id: '/tmp/skills/meal-planner/SKILL.md',
      name: 'meal-planner',
      title: '家庭膳食与买菜清单',
      summary: '规划菜单与去重买菜清单。',
      category: 'lifestyle',
      description: 'meal planner',
      scope: 'bundled',
      dir: '/tmp/skills/meal-planner',
      file: '/tmp/skills/meal-planner/SKILL.md',
      files: 0,
      enabled: true,
      promptTokens: 62,
    },
    {
      id: '/tmp/skills/video-production/SKILL.md',
      name: 'video-production',
      title: '视频制作工作流',
      summary: '端到端 AI 视频制作工作流。',
      category: 'creative',
      description: 'video production',
      scope: 'bundled',
      dir: '/tmp/skills/video-production',
      file: '/tmp/skills/video-production/SKILL.md',
      files: 0,
      enabled: true,
      promptTokens: 70,
    },
  ],
};

describe('SkillsSection 4-category view', () => {
  it.each([
    [
      'zh-CN',
      '办公文档套件',
      '工作助手',
      '生活助手',
      '创意与工作流',
    ],
    [
      'en-US',
      'Office Document Suite',
      'Work Assistants',
      'Lifestyle Assistants',
      'Creative &amp; Workflows',
    ],
  ] as const)(
    'renders all four skill categories, bespoke icons, and clean i18n in %s',
    (locale, officeSec, workSec, lifeSec, creativeSec) => {
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
          <SkillsSection
            skillPacks={mockPacks}
            skillPackProgress={null}
            busySkillPack=""
            skillPackEnvBusy={false}
            skillPackError=""
            skills={mockSkills}
            busySkill=""
            skillError=""
            onTogglePack={noop}
            onToggleSkill={noop}
          />
        </I18nextProvider>,
      );

      expect(html).toContain(officeSec);
      expect(html).toContain(workSec);
      expect(html).toContain(lifeSec);
      expect(html).toContain(creativeSec);
      expect(html).toContain('会议纪要与行动项');
      expect(html).toContain('发票与报销单整理');
      expect(html).toContain('家庭膳食与买菜清单');
      expect(html).toContain('视频制作工作流');
      // Bespoke gradient colors for meeting (#0284C7), receipt (#D97706), and meal (#65A30D).
      expect(html).toContain('#0284C7');
      expect(html).toContain('#D97706');
      expect(html).toContain('#65A30D');
      // FilterPills uses accessible toggle group semantics instead of mismatched tablist without tabpanel.
      expect(html).toContain('role="group"');
      expect(html).toContain('aria-pressed="true"');
      expect(html).not.toMatch(/capabilities\.(ui|skills)\.[a-z]/i);
    },
  );
});
