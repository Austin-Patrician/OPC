import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { ShortcutsPage } from './ShortcutsPage';

describe('ShortcutsPage settings module', () => {
  it.each([
    ['zh-CN', '快捷键', '系统级全局唤起', '对话与输入', '页面导航', '界面与桌面伙伴', '输入框基础手势'],
    ['en-US', 'Shortcuts', 'System-wide global summon', 'Chat &amp; composer', 'Navigation', 'View &amp; Buddy companion', 'Built-in composer gestures'],
  ] as const)(
    'renders all shortcut sections and default keycaps in %s',
    (locale, title, globalTitle, chatGroup, navGroup, viewGroup, builtinTitle) => {
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
          <ShortcutsPage />
        </I18nextProvider>,
      );

      expect(html).toContain(title);
      expect(html).toContain(globalTitle);
      expect(html).toContain(chatGroup);
      expect(html).toContain(navGroup);
      expect(html).toContain(viewGroup);
      expect(html).toContain(builtinTitle);
      expect(html).toContain(locale === 'zh-CN' ? '开始 / 结束语音录音' : 'Start / stop voice recording');
      expect(html).toContain(locale === 'zh-CN' ? '录音中结束并发送' : 'Finish voice recording &amp; send');
      expect(html).not.toMatch(/shortcuts\.[a-z]/i);
      expect(html).not.toContain('{{name}}');
    },
  );
});
