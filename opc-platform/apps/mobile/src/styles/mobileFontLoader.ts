import type { FontFamilyId } from '@opc/shared/themePresets';

const loaded = new Set<string>();

function loadOnce(key: string, loader: () => Promise<unknown>): Promise<void> {
  if (loaded.has(key)) return Promise.resolve();
  loaded.add(key);
  return loader()
    .then(() => undefined)
    .catch(() => {
      loaded.delete(key);
    });
}

/** Loads offline bundled variable font stylesheets required for the selected font family. */
export function ensureMobileFontLoaded(fontFamilyId: FontFamilyId): Promise<void> {
  switch (fontFamilyId) {
    case 'inter':
    case 'noto':
    case 'mono':
      // Inter & JetBrains Mono CSS are eagerly imported in main.tsx; load full CJK subset lazily.
      return loadOnce('noto-sans-sc', () => import('@fontsource-variable/noto-sans-sc'));
    case 'jakarta':
      return Promise.all([
        loadOnce('plus-jakarta-sans', () => import('@fontsource-variable/plus-jakarta-sans')),
        loadOnce('noto-sans-sc', () => import('@fontsource-variable/noto-sans-sc')),
      ]).then(() => undefined);
    case 'serif':
      return Promise.all([
        loadOnce('newsreader', () => import('@fontsource-variable/newsreader')),
        loadOnce('noto-serif-sc', () => import('@fontsource-variable/noto-serif-sc')),
      ]).then(() => undefined);
    case 'system':
    default:
      return Promise.resolve();
  }
}

/** Preloads all embedded font presets when visiting Settings → 外观与排版. */
export function preloadMobileFonts(): Promise<void> {
  return Promise.all([
    ensureMobileFontLoaded('inter'),
    ensureMobileFontLoaded('jakarta'),
    ensureMobileFontLoaded('serif'),
    ensureMobileFontLoaded('mono'),
  ]).then(() => undefined);
}
