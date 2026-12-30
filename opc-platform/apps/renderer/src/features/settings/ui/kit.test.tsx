import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ModelTable } from './kit';

describe('ModelTable', () => {
  it('renders a single semantic table inside a keyboard-accessible region scroller', () => {
    const html = renderToStaticMarkup(
      <ModelTable
        testId="sample-model-table"
        ariaLabelledBy="sample-table-title"
        scrollerClassName="max-h-[22rem]"
        minWidth="47.75rem"
      >
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Price</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Model A</td>
            <td>0.5</td>
          </tr>
        </tbody>
      </ModelTable>,
    );

    expect(html.match(/<table\b/g)).toHaveLength(1);
    expect(html).toContain('data-testid="sample-model-table"');
    expect(html).toContain('role="region"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-labelledby="sample-table-title"');
    expect(html).toContain('buddy-model-table-scroller');
    expect(html).toContain('buddy-model-table text-sm');
    expect(html).toContain('min-width:47.75rem');
    expect(html).toContain('scope="col"');
  });

  it('supports ariaLabel, custom frame classes, and omits min-width when not needed', () => {
    const html = renderToStaticMarkup(
      <ModelTable
        testId="compact-model-table"
        ariaLabel="Video models"
        frameClassName="min-h-0 flex-1"
      >
        <tbody>
          <tr>
            <td>Model B</td>
          </tr>
        </tbody>
      </ModelTable>,
    );

    expect(html).toContain('aria-label="Video models"');
    expect(html).toContain('min-h-0 flex-1');
    expect(html).not.toContain('min-width:');
  });
});
