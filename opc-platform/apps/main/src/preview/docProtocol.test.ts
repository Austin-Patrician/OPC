import { describe, expect, it } from 'vitest';
import { resolveDocAssetTarget } from './docProtocol';

describe('resolveDocAssetTarget', () => {
  it('parses single-file session ids and HTML workspace subpaths', () => {
    expect(resolveDocAssetTarget('/session-123')).toEqual({ sessionId: 'session-123' });
    expect(resolveDocAssetTarget('/session-123/report.html')).toEqual({
      sessionId: 'session-123',
      subPath: 'report.html',
    });
    expect(resolveDocAssetTarget('/session-123/assets/styles/main.css')).toEqual({
      sessionId: 'session-123',
      subPath: 'assets/styles/main.css',
    });
    expect(resolveDocAssetTarget('/session-123/%E5%91%A8%E6%8A%A5.html')).toEqual({
      sessionId: 'session-123',
      subPath: '周报.html',
    });
  });

  it('rejects empty ids, malformed percent-encoding, and NUL bytes', () => {
    expect(resolveDocAssetTarget('/')).toBeNull();
    expect(resolveDocAssetTarget('/%E0%A4%A')).toBeNull();
    expect(resolveDocAssetTarget('/session-1%00bad/a.css')).toBeNull();
    expect(resolveDocAssetTarget('/session-1/a%00b.css')).toBeNull();
  });
});
