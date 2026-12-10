import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChannelBrandIcon, type ChannelBrandId } from './ChannelBrandIcon';

describe('ChannelBrandIcon', () => {
  it('renders a sized brand icon for every channel including mobile remote', () => {
    const ids: ChannelBrandId[] = [
      'remote',
      'feishu',
      'dingtalk',
      'slack',
      'wecom',
      'telegram',
      'qq',
      'github',
    ];
    for (const id of ids) {
      const html = renderToStaticMarkup(<ChannelBrandIcon channelId={id} className="size-4 shrink-0" />);
      expect(html).toContain('size-4');
      expect(html).toContain('shrink-0');
    }
  });
});
