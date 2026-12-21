import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import '@/shared/i18n';
import { ChatEmailChip, ChatFilePathChip, ChatUrlChip } from './ChatEntityChips';

const renderChip = (element: ReactElement) => renderToStaticMarkup(element);

describe('ChatUrlChip', () => {
  it('renders autolink URL with site favicon, middle vertical alignment, and omits trailing copy button and arrow icon', () => {
    const html = renderChip(<ChatUrlChip href="https://github.com/org/repo/issues/1" />);

    expect(html).toContain('<a ');
    expect(html).toContain('href="https://github.com/org/repo/issues/1"');
    expect(html).toContain('github.com');
    expect(html).toContain('/org/repo/issues/1');
    expect(html).toContain('align-middle');
    expect(html).not.toContain('align-baseline');
    expect(html).toContain('opc-chip-label');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('lucide-arrow-up-right');
    expect(html.match(/<svg/g)).toHaveLength(1);
  });

  it('renders custom link text cleanly without trailing buttons or arrows', () => {
    const html = renderChip(
      <ChatUrlChip href="https://feishu.cn/docx/abc">飞书文档</ChatUrlChip>,
    );

    expect(html).toContain('<a ');
    expect(html).toContain('飞书文档');
    expect(html).toContain('<img ');
    expect(html).toContain('align-middle');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('lucide-arrow-up-right');
    expect(html).not.toContain('<svg');
  });
});

describe('ChatFilePathChip & ChatEmailChip', () => {
  it('vertically centers path cards with surrounding prose via align-middle and trimmed chip labels', () => {
    const html = renderChip(
      <ChatFilePathChip
        file={{
          type: 'file',
          raw: 'E:\\outputs\\季报.xlsx',
          path: 'E:\\outputs\\季报.xlsx',
          fileName: '季报.xlsx',
          ext: 'xlsx',
          isAbsolute: true,
          isDirectory: false,
          fromFileUrl: false,
        }}
      >
        E:\outputs\季报.xlsx
      </ChatFilePathChip>,
    );

    expect(html).toContain('<button');
    expect(html).toContain('align-middle');
    expect(html).not.toContain('align-baseline');
    expect(html).toContain('opc-chip-label');
    expect(html).toContain('E:\\outputs\\季报.xlsx');
  });

  it('vertically centers email chips with surrounding prose', () => {
    const html = renderChip(<ChatEmailChip email="dev@example.com" />);

    expect(html).toContain('mailto:dev@example.com');
    expect(html).toContain('align-middle');
    expect(html).not.toContain('align-baseline');
    expect(html).toContain('opc-chip-label');
  });
});
