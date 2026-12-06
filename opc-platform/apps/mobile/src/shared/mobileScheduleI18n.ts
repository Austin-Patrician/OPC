import { SCHEDULE_TEMPLATES, type ScheduleTemplatePreset } from '@opc/shared/schedules';

export interface MobileLocalizedScheduleTemplate extends ScheduleTemplatePreset {
  pillZh: string;
  pillEn: string;
  titleZh: string;
  titleEn: string;
  instructionZh: string;
  instructionEn: string;
}

const TEMPLATE_COPY_BY_ID: Record<
  ScheduleTemplatePreset['id'],
  {
    pillZh: string;
    pillEn: string;
    titleZh: string;
    titleEn: string;
    instructionZh: string;
    instructionEn: string;
  }
> = {
  morningBrief: {
    pillZh: '每日行业早报',
    pillEn: 'Daily Brief',
    titleZh: '每日行业早报',
    titleEn: 'Daily Industry Brief',
    instructionZh:
      '检索近 24 小时行业动态与重点新闻，提炼 3-5 条关键趋势与行动建议并向我汇报。',
    instructionEn:
      'Review key industry news from the past 24 hours and send me 3-5 trends with actionable takeaways.',
  },
  weekdayWrap: {
    pillZh: '工作日工作小结',
    pillEn: 'Workday Wrap',
    titleZh: '工作日工作小结',
    titleEn: 'Weekday Wrap-up',
    instructionZh: '汇总今天已推进的待办与产出，整理明日优先事项清单发给我。',
    instructionEn:
      'Summarize today’s completed tasks and deliverables, and draft tomorrow’s priority list.',
  },
  weeklyDigest: {
    pillZh: '每周复盘摘要',
    pillEn: 'Weekly Recap',
    titleZh: '每周复盘摘要',
    titleEn: 'Weekly Review Digest',
    instructionZh: '回顾本周关键成果、遗留堵点与数据变化，生成一份简洁的周报草稿。',
    instructionEn:
      'Review this week’s milestones, open blockers, and key metrics to draft a concise weekly summary.',
  },
  oneTimeReminder: {
    pillZh: '一次性跟进提醒',
    pillEn: 'One-Time Check',
    titleZh: '一次性跟进提醒',
    titleEn: 'One-Time Follow-up',
    instructionZh: '到点准时提醒我检查当前事项进展，并给出下一步确认清单。',
    instructionEn:
      'Remind me on time to check progress on this task and prepare a quick next-step checklist.',
  },
};

/**
 * Strictly 3 one-tap recurring schedule templates for mobile creation/empty state
 * so they always fit neatly without horizontal scrolling.
 */
export const MOBILE_SCHEDULE_QUICK_TEMPLATES: readonly MobileLocalizedScheduleTemplate[] =
  SCHEDULE_TEMPLATES.slice(0, 3).map((preset) => {
    const copy = TEMPLATE_COPY_BY_ID[preset.id];
    return {
      ...preset,
      pillZh: copy.pillZh,
      pillEn: copy.pillEn,
      titleZh: copy.titleZh,
      titleEn: copy.titleEn,
      instructionZh: copy.instructionZh,
      instructionEn: copy.instructionEn,
    };
  });

/** Resolves localized pill, title, and instruction copy for any `ScheduleTemplatePreset`. */
export function resolveScheduleTemplateCopy(
  preset: ScheduleTemplatePreset,
  isEn: boolean,
): { pill: string; title: string; instruction: string } {
  const copy = TEMPLATE_COPY_BY_ID[preset.id];
  if (!copy) {
    return {
      pill: preset.defaultTitle,
      title: preset.defaultTitle,
      instruction: preset.defaultInstruction,
    };
  }
  return {
    pill: isEn ? copy.pillEn : copy.pillZh,
    title: isEn ? copy.titleEn : copy.titleZh,
    instruction: isEn ? copy.instructionEn : copy.instructionZh,
  };
}
