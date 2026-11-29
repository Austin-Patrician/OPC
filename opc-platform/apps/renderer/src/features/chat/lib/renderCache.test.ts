import { describe, expect, it } from 'vitest';
import { LruCache, TimedMediaUrlCache } from './renderCache';

describe('LruCache', () => {
  it('命中读写并在访问后刷新最近使用顺序，超出容量时淘汰最久未使用的条目', () => {
    const cache = new LruCache<string, number>(2);
    cache.set('a', 1);
    cache.set('b', 2);

    // Touch 'a' so 'b' becomes the least recently used entry.
    expect(cache.get('a')).toBe(1);

    cache.set('c', 3);
    expect(cache.size).toBe(2);
    expect(cache.has('b')).toBe(false);
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);

    expect(cache.delete('a')).toBe(true);
    expect(cache.has('a')).toBe(false);

    cache.clear();
    expect(cache.size).toBe(0);
  });
});

describe('TimedMediaUrlCache', () => {
  it('在有效期内命中并在过期或手动淘汰后自动失效', () => {
    const cache = new TimedMediaUrlCache(2, 1_000);
    cache.set('k1', 'opc-media://asset/1', 1_000, 10_000);
    expect(cache.get('k1', 10_500)).toBe('opc-media://asset/1');
    expect(cache.get('k1', 11_000)).toBeUndefined();

    cache.set('k2', 'opc-media://asset/2', 5_000, 11_000);
    expect(cache.delete('k2')).toBe(true);
    expect(cache.get('k2', 11_100)).toBeUndefined();
  });
});
