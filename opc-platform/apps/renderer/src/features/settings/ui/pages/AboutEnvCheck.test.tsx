import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import type { AppInfo, DiagnosticsReport } from '@opc/shared/ipc';
import i18n from '@/shared/i18n';
import {
  AboutEnvCheck,
  formatDiagnosticsClipboardText,
  formatPlatformSummary,
} from './AboutEnvCheck';

const SAMPLE_APP_INFO: AppInfo = {
  name: 'Buddy',
  version: '0.1.4',
  platform: 'darwin',
  arch: 'arm64',
  packaged: true,
  versions: {
    electron: '35.2.0',
    chrome: '134.0.6998.89',
    node: '22.14.0',
  },
  userDataPath: '/Users/demo/Library/Application Support/Buddy',
};

const SAMPLE_DIAGNOSTICS: DiagnosticsReport = {
  generatedAt: '2026-12-01T13:00:00.000Z',
  app: SAMPLE_APP_INFO,
  probes: [
    {
      id: 'sqlite',
      title: 'SQLite（better-sqlite3 原生模块）',
      status: 'ok',
      detail: 'SQLite 3.46.1 · journal=wal · company 行数=1 · quick_check=ok',
      durationMs: 3,
    },
    {
      id: 'sqlite-vec',
      title: 'sqlite-vec（向量扩展）',
      status: 'ok',
      detail: 'vec_version=v0.1.6 · id integer primary key · vec0.dylib',
      durationMs: 2,
    },
    {
      id: 'pi-durable',
      title: 'pi-durable（跨重启持久化）',
      status: 'ok',
      detail: 'entry 在 Harness 关闭并重开后仍存在',
      durationMs: 4,
    },
    {
      id: 'sandbox',
      title: '沙箱 / 命令执行隔离',
      status: 'ok',
      detail: 'seatbelt active',
      durationMs: 12,
    },
    {
      id: 'filesystem',
      title: '用户数据目录可写',
      status: 'ok',
      detail: '/Users/demo/probe',
      durationMs: 1,
    },
    {
      id: 'isolation',
      title: '渲染进程隔离（nodeIntegration=false）',
      status: 'ok',
      detail: 'contextIsolation + sandbox',
      durationMs: 0,
    },
    {
      id: 'packaging',
      title: '打包状态（app.isPackaged）',
      status: 'ok',
      detail: '已打包 · resources=Resources',
      durationMs: 0,
    },
  ],
  errors: [],
};

describe('AboutEnvCheck', () => {
  it('formats platform labels cleanly', () => {
    expect(formatPlatformSummary('darwin', 'arm64')).toBe('macOS · Apple Silicon');
    expect(formatPlatformSummary('win32', 'x64')).toBe('Windows · x64');
  });

  it.each([
    ['zh-CN', '运行环境正常', '本地数据库', '正常 · 记忆向量检索已就绪'],
    ['en-US', 'Environment healthy', 'Local database', 'Ready · local vector search active'],
  ] as const)(
    'renders user-friendly status tiles and keeps raw jargon hidden by default in %s',
    (locale, summaryTitle, dbTitle, vecCopy) => {
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
          <AboutEnvCheck
            appInfo={SAMPLE_APP_INFO}
            checkOpen
            diagnostics={SAMPLE_DIAGNOSTICS}
            checkingEnv={false}
            checkEnvError={null}
            onToggle={vi.fn()}
            onRunCheck={vi.fn()}
          />
        </I18nextProvider>,
      );

      expect(html).toContain(summaryTitle);
      expect(html).toContain(dbTitle);
      expect(html).toContain(vecCopy);
      expect(html).toContain('macOS · Apple Silicon');
      expect(html).not.toContain('vec_version=v0.1.6');
      expect(html).not.toContain('journal=wal');
      expect(html).not.toContain('nodeIntegration=false');
      expect(html).not.toContain('查看技术详情');
      expect(html).not.toContain('Technical details');
      expect(html).not.toMatch(/settings\.about\.probes\./i);
    },
  );

  it('surfaces error message immediately when a probe fails and includes technical report in clipboard formatter', () => {
    const failedReport: DiagnosticsReport = {
      ...SAMPLE_DIAGNOSTICS,
      probes: [
        {
          id: 'sqlite-vec',
          title: 'sqlite-vec（向量扩展）',
          status: 'failed',
          detail: 'dlopen(vec0.dylib) symbol not found',
          durationMs: 5,
        },
      ],
      errors: ['sqlite-vec'],
    };

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <AboutEnvCheck
          appInfo={SAMPLE_APP_INFO}
          checkOpen
          diagnostics={failedReport}
          checkingEnv={false}
          checkEnvError={null}
          onToggle={vi.fn()}
          onRunCheck={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(html).toContain('发现 1 项环境异常');
    expect(html).toContain('dlopen(vec0.dylib) symbol not found');

    const clipboardText = formatDiagnosticsClipboardText(SAMPLE_DIAGNOSTICS, SAMPLE_APP_INFO);
    expect(clipboardText).toContain('App: Buddy v0.1.4 (release)');
    expect(clipboardText).toContain('[OK] sqlite-vec');
  });
});
