import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import type { DouyinStatus, PiSkillCatalog, SkillPackCatalogView } from '@opc/shared/ipc';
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
    sandboxBackend: 'windows-restricted',
    sandboxDetail: 'Windows 内核受限令牌写隔离 · opc-win-sandbox.exe',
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

  it('renders unified Douyin card inside Work Assistants category without duplicate standalone douyin-open-cli entry', () => {
    const douyinStatus: DouyinStatus = {
      installState: 'ready',
      authState: 'authenticated',
      enabled: true,
      healthy: true,
      binary: '/tmp/douyin/bin/douyin-open-cli',
      version: '1.0.12',
      configDir: '/tmp/douyin/config',
      skillDir: '/tmp/douyin/skills/douyin-open-cli',
      skillReady: true,
      accountLabel: '星图运营号',
    };
    const skillsWithManagedDouyin: PiSkillCatalog = {
      ...mockSkills,
      entries: [
        ...mockSkills.entries,
        {
          id: '/tmp/douyin/skills/douyin-open-cli/SKILL.md',
          name: 'douyin-open-cli',
          title: 'douyin-open-cli',
          summary: 'Douyin CLI companion skill',
          category: 'work',
          description: 'Douyin CLI',
          scope: 'managed',
          dir: '/tmp/douyin/skills/douyin-open-cli',
          file: '/tmp/douyin/skills/douyin-open-cli/SKILL.md',
          files: 2,
          enabled: true,
          promptTokens: 120,
        },
      ],
    };

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <SkillsSection
          skillPacks={mockPacks}
          skillPackProgress={null}
          busySkillPack=""
          skillPackEnvBusy={false}
          skillPackError=""
          skills={skillsWithManagedDouyin}
          busySkill=""
          skillError=""
          douyin={douyinStatus}
          onTogglePack={noop}
          onToggleSkill={noop}
          onToggleDouyin={noop}
          onManageDouyin={noop}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('data-testid="skill-douyin-open-cli"');
    expect(html).toContain('星图运营号');
    expect(html).toContain('扫码登录 / 管理');
    expect(html).toContain('v1.0.12');
    expect(html).not.toContain('skill-managed-douyin-open-cli');
    expect(html).not.toMatch(/capabilities\.douyin\.[a-z]/i);
  });

  it('renders the six newly bundled daily office and lifestyle skills with bespoke icon artwork', () => {
    const everydaySkills: PiSkillCatalog = {
      ...mockSkills,
      entries: [
        ...mockSkills.entries,
        {
          id: '/tmp/skills/storage-analyzer/SKILL.md',
          name: 'storage-analyzer',
          title: 'C盘与电脑空间清理助手',
          summary: '只读扫描 C 盘与微信空间占用。',
          category: 'work',
          description: 'disk cleanup',
          scope: 'bundled',
          dir: '/tmp/skills/storage-analyzer',
          file: '/tmp/skills/storage-analyzer/SKILL.md',
          files: 7,
          enabled: true,
          promptTokens: 80,
        },
        {
          id: '/tmp/skills/file-organizer/SKILL.md',
          name: 'file-organizer',
          title: '桌面与下载文件整理',
          summary: '盘点并归档乱序文件夹。',
          category: 'work',
          description: 'file organizer',
          scope: 'bundled',
          dir: '/tmp/skills/file-organizer',
          file: '/tmp/skills/file-organizer/SKILL.md',
          files: 2,
          enabled: true,
          promptTokens: 70,
        },
        {
          id: '/tmp/skills/humanizer-zh/SKILL.md',
          name: 'humanizer-zh',
          title: '去AI味与高情商职场写作',
          summary: '改成真诚自然的真人口吻。',
          category: 'work',
          description: 'humanizer',
          scope: 'bundled',
          dir: '/tmp/skills/humanizer-zh',
          file: '/tmp/skills/humanizer-zh/SKILL.md',
          files: 1,
          enabled: true,
          promptTokens: 70,
        },
        {
          id: '/tmp/skills/contract-reader/SKILL.md',
          name: 'contract-reader',
          title: '合同与协议大白话排雷',
          summary: '大白话梳理租房与劳动合同陷阱。',
          category: 'lifestyle',
          description: 'contract reader',
          scope: 'bundled',
          dir: '/tmp/skills/contract-reader',
          file: '/tmp/skills/contract-reader/SKILL.md',
          files: 1,
          enabled: true,
          promptTokens: 70,
        },
        {
          id: '/tmp/skills/travel-planner/SKILL.md',
          name: 'travel-planner',
          title: '周末与假期出游攻略',
          summary: '排顺路行程与打包清单。',
          category: 'lifestyle',
          description: 'travel planner',
          scope: 'bundled',
          dir: '/tmp/skills/travel-planner',
          file: '/tmp/skills/travel-planner/SKILL.md',
          files: 1,
          enabled: true,
          promptTokens: 70,
        },
        {
          id: '/tmp/skills/photo-privacy-helper/SKILL.md',
          name: 'photo-privacy-helper',
          title: '证件加水印与图片本地压缩',
          summary: '本地添加防盗水印与精确压缩。',
          category: 'lifestyle',
          description: 'photo privacy',
          scope: 'bundled',
          dir: '/tmp/skills/photo-privacy-helper',
          file: '/tmp/skills/photo-privacy-helper/SKILL.md',
          files: 2,
          enabled: true,
          promptTokens: 70,
        },
      ],
    };

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <SkillsSection
          skillPacks={mockPacks}
          skillPackProgress={null}
          busySkillPack=""
          skillPackEnvBusy={false}
          skillPackError=""
          skills={everydaySkills}
          busySkill=""
          skillError=""
          onTogglePack={noop}
          onToggleSkill={noop}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('C盘与电脑空间清理助手');
    expect(html).toContain('桌面与下载文件整理');
    expect(html).toContain('去AI味与高情商职场写作');
    expect(html).toContain('合同与协议大白话排雷');
    expect(html).toContain('周末与假期出游攻略');
    expect(html).toContain('证件加水印与图片本地压缩');
    // Bespoke gradients/strokes for storage (#0EA5E9), organizer (#6366F1), humanizer (#F43F5E), contract (#B45309), travel (#2DD4BF), photo (#059669)
    expect(html).toContain('#0EA5E9');
    expect(html).toContain('#6366F1');
    expect(html).toContain('#F43F5E');
    expect(html).toContain('#B45309');
    expect(html).toContain('#2DD4BF');
    expect(html).toContain('#059669');
  });
});
