/**
 * Splits a streaming Markdown string into completed leading blocks (which can
 * be memoized once finished) and a single active tail block that is still
 * growing. Never splits inside fenced code blocks (``` / ~~~) or display math
 * blocks ($$) so incomplete constructs stay intact while streaming.
 */
export function splitStreamingMarkdownBlocks(text: string): {
  stableBlocks: string[];
  activeBlock: string;
} {
  if (!text) return { stableBlocks: [], activeBlock: '' };

  const lines = text.split('\n');
  const stableBlocks: string[] = [];
  let current: string[] = [];
  let fenceMarker: '`' | '~' | null = null;
  let fenceLength = 0;
  let inMathBlock = false;

  const flushCurrent = () => {
    const joined = current.join('\n').trim();
    if (joined) stableBlocks.push(joined);
    current = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (fenceMarker) {
      current.push(line);
      const closeRe = fenceMarker === '`' ? /^`{3,}\s*$/ : /^~{3,}\s*$/;
      if (closeRe.test(trimmed) && trimmed.length >= fenceLength) {
        fenceMarker = null;
        fenceLength = 0;
      }
      continue;
    }

    if (inMathBlock) {
      current.push(line);
      if (trimmed === '$$') {
        inMathBlock = false;
      }
      continue;
    }

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      if (current.length > 0) {
        flushCurrent();
      }
      fenceMarker = fenceMatch[1]![0] as '`' | '~';
      fenceLength = fenceMatch[1]!.length;
      current.push(line);
      continue;
    }

    if (trimmed === '$$') {
      inMathBlock = true;
      current.push(line);
      continue;
    }

    if (trimmed === '') {
      // Blank line outside fenced code/math closes the current paragraph/block
      // only if there is at least one non-empty line accumulated.
      if (current.length > 0) {
        flushCurrent();
      }
      continue;
    }

    current.push(line);
  }

  const tail = current.join('\n').trim();
  if (tail) {
    return { stableBlocks, activeBlock: tail };
  }
  if (stableBlocks.length > 0) {
    // Keep the last block active if text ends with trailing blank lines, unless
    // we already have completed blocks preceding it.
    const last = stableBlocks.pop()!;
    return { stableBlocks, activeBlock: last };
  }
  return { stableBlocks: [], activeBlock: '' };
}

export interface OpenCodeFence {
  language: string;
  code: string;
}

/**
 * Detects when the trailing streaming `activeBlock` is an unclosed fenced code
 * block (e.g. ```` ```ts\nconst x = 1; ````) so the renderer can paint a
 * lightweight `<pre><code>` in O(1) instead of re-running `unified`/`remark`
 * over a growing multi-hundred-line code block every animation frame.
 */
export function parseOpenCodeFence(block: string): OpenCodeFence | null {
  if (!block) return null;
  const openMatch = block.match(/^(`{3,}|~{3,})([^\n]*)(?:\n([\s\S]*))?$/);
  if (!openMatch) return null;
  const markerChar = openMatch[1]![0] as '`' | '~';
  const markerLen = openMatch[1]!.length;
  const info = openMatch[2]?.trim() ?? '';
  const body = openMatch[3] ?? '';

  if (body) {
    const closeRe = markerChar === '`' ? /^`{3,}\s*$/ : /^~{3,}\s*$/;
    const lines = body.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i]!.trim();
      if (closeRe.test(trimmed) && trimmed.length >= markerLen) {
        return null;
      }
    }
  }

  const language = info.split(/\s+/)[0]?.toLowerCase() || 'code';
  return { language, code: body };
}
