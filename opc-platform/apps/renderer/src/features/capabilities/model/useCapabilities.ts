import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CapabilityCatalog,
  DouyinInstallProgress,
  DouyinSettings,
  DouyinStatus,
  PiExtensionCatalog,
  PiExtensionView,
  PiSkillCatalog,
  PiSkillView,
  SkillPackCatalogView,
  SkillPackProgress,
  SkillPackView,
} from '@opc/shared/ipc';
import { distinctToolNames, groupExtensions } from './grouping';

/**
 * Data layer shared by the 技能与工具 settings pages.
 *
 * Extensions, tools and skills all read from the same runtime snapshot, so the
 * three pages must not each load (and drift) on their own. Keeping the load and
 * toggle logic here means a switch flipped on one page is reflected on refresh
 * of the others without any duplicated state machine.
 */
export function useCapabilities() {
  const [catalog, setCatalog] = useState<CapabilityCatalog | null>(null);
  const [extensions, setExtensions] = useState<PiExtensionCatalog | null>(null);
  const [skills, setSkills] = useState<PiSkillCatalog | null>(null);
  const [skillPacks, setSkillPacks] = useState<SkillPackCatalogView | null>(null);
  const [skillPackProgress, setSkillPackProgress] = useState<SkillPackProgress | null>(null);
  const [error, setError] = useState('');
  const [extensionError, setExtensionError] = useState('');
  const [busyExtension, setBusyExtension] = useState('');
  const [skillError, setSkillError] = useState('');
  const [busySkill, setBusySkill] = useState('');
  const [skillPackError, setSkillPackError] = useState('');
  const [busySkillPack, setBusySkillPack] = useState('');
  const [skillPackEnvBusy, setSkillPackEnvBusy] = useState(false);
  const [douyinStatus, setDouyinStatus] = useState<DouyinStatus | null>(null);
  const [douyinSettings, setDouyinSettings] = useState<DouyinSettings | null>(null);
  const [douyinProgress, setDouyinProgress] = useState<DouyinInstallProgress | null>(null);
  const [douyinBusy, setDouyinBusy] = useState(false);
  const [douyinError, setDouyinError] = useState('');
  const [loading, setLoading] = useState(false);
  const skillsRequest = useRef(0);

  const loadSkills = useCallback(async () => {
    const request = ++skillsRequest.current;
    const snapshot = await window.opc?.skills.list();
    if (request === skillsRequest.current) setSkills(snapshot ?? null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [next, found, packs, douyin, douyinCfg] = await Promise.all([
        window.opc?.capabilities.list(),
        window.opc?.extensions.list(),
        window.opc?.skillPacks?.list(),
        window.opc?.douyin?.status(),
        window.opc?.douyin?.getSettings(),
        loadSkills(),
      ]);
      setCatalog(next ?? null);
      setExtensions(found ?? null);
      setSkillPacks(packs ?? null);
      setDouyinStatus(douyin ?? null);
      setDouyinSettings(douyinCfg ?? null);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [loadSkills]);

  const refreshSnapshots = useCallback(async () => {
    const [refreshed, douyin, douyinCfg] = await Promise.all([
      window.opc?.capabilities.list(),
      window.opc?.douyin?.status().catch(() => undefined),
      window.opc?.douyin?.getSettings().catch(() => undefined),
      loadSkills(),
    ]);
    if (refreshed) setCatalog(refreshed);
    if (douyin) setDouyinStatus(douyin);
    if (douyinCfg) setDouyinSettings(douyinCfg);
  }, [loadSkills]);

  const runDouyinAction = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      setDouyinBusy(true);
      setDouyinError('');
      try {
        const result = await fn();
        await refreshSnapshots();
        return result;
      } catch (cause) {
        setDouyinError(cause instanceof Error ? cause.message : String(cause));
        return undefined;
      } finally {
        setDouyinBusy(false);
      }
    },
    [refreshSnapshots],
  );

  const installDouyin = useCallback(
    () => runDouyinAction(async () => window.opc?.douyin?.install()),
    [runDouyinAction],
  );

  const upgradeDouyin = useCallback(
    () => runDouyinAction(async () => window.opc?.douyin?.upgrade()),
    [runDouyinAction],
  );

  const checkDouyinUpdate = useCallback(
    () => runDouyinAction(async () => window.opc?.douyin?.checkUpdate()),
    [runDouyinAction],
  );

  const uninstallDouyin = useCallback(
    (deleteConfig = false) =>
      runDouyinAction(async () => window.opc?.douyin?.uninstall(deleteConfig)),
    [runDouyinAction],
  );

  const logoutDouyin = useCallback(
    () => runDouyinAction(async () => window.opc?.douyin?.logout()),
    [runDouyinAction],
  );

  const updateDouyinSettings = useCallback(
    async (patch: Partial<DouyinSettings>) =>
      runDouyinAction(async () => {
        const next = await window.opc?.douyin?.setSettings(patch);
        if (next) setDouyinSettings(next);
        return next;
      }),
    [runDouyinAction],
  );

  const toggleDouyin = useCallback(
    async (next: boolean) => {
      if (!window.opc?.douyin) return;
      await runDouyinAction(async () => {
        const updatedSettings = await window.opc!.douyin.setSettings({ enabled: next });
        setDouyinSettings(updatedSettings);
        const current = await window.opc!.douyin.status();
        if (next && !current.binary) {
          return await window.opc!.douyin.install();
        }
        return current;
      });
    },
    [runDouyinAction],
  );

  const toggleExtension = useCallback(async (entry: PiExtensionView, next: boolean) => {
    setBusyExtension(entry.id);
    setExtensionError('');
    try {
      const updated = await window.opc?.extensions.setEnabled(entry.id, next, true);
      if (updated) setExtensions(updated);
      // The registry changed, so the per-agent snapshot is stale as well.
      const refreshed = await window.opc?.capabilities.list();
      if (refreshed) setCatalog(refreshed);
    } catch (cause) {
      setExtensionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyExtension('');
    }
  }, []);

  const toggleSkill = useCallback(async (entry: PiSkillView, next: boolean) => {
    const request = ++skillsRequest.current;
    setBusySkill(entry.id);
    setSkillError('');
    try {
      const updated = await window.opc?.skills.setEnabled(entry.id, next);
      if (updated && request === skillsRequest.current) setSkills(updated);
      // The skills prompt section is part of the registry, so refresh both.
      const refreshed = await window.opc?.capabilities.list();
      if (refreshed) setCatalog(refreshed);
    } catch (cause) {
      setSkillError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusySkill('');
    }
  }, []);

  const toggleSkillPack = useCallback(
    async (pack: SkillPackView, next: boolean) => {
      if (!window.opc?.skillPacks) return;
      setBusySkillPack(pack.id);
      setSkillPackError('');
      try {
        const updated = await window.opc.skillPacks.setEnabled(pack.id, next);
        setSkillPacks(updated);
        await refreshSnapshots();
      } catch (cause) {
        setSkillPackError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusySkillPack('');
      }
    },
    [refreshSnapshots],
  );

  const runSkillPackEnvAction = useCallback(
    async (action: () => Promise<SkillPackCatalogView>) => {
      setSkillPackEnvBusy(true);
      setSkillPackError('');
      try {
        const updated = await action();
        setSkillPacks(updated);
        if (updated.env.error) setSkillPackError(updated.env.error);
        await refreshSnapshots();
      } catch (cause) {
        setSkillPackError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setSkillPackEnvBusy(false);
      }
    },
    [refreshSnapshots],
  );

  const enableAllSkillPacks = useCallback(async () => {
    if (!window.opc?.skillPacks) return;
    await runSkillPackEnvAction(() => window.opc!.skillPacks.enableAll());
  }, [runSkillPackEnvAction]);

  const prepareSkillPackEnv = useCallback(async () => {
    if (!window.opc?.skillPacks) return;
    await runSkillPackEnvAction(() => window.opc!.skillPacks.prepareEnv());
  }, [runSkillPackEnvAction]);

  const upgradeSkillPackEnv = useCallback(async () => {
    if (!window.opc?.skillPacks) return;
    await runSkillPackEnvAction(() => window.opc!.skillPacks.upgradeEnv());
  }, [runSkillPackEnvAction]);

  const uninstallSkillPackEnv = useCallback(async () => {
    if (!window.opc?.skillPacks) return;
    await runSkillPackEnvAction(() => window.opc!.skillPacks.uninstallEnv());
  }, [runSkillPackEnvAction]);

  useEffect(() => {
    const unsubscribeSkills = window.opc?.skills.onChanged?.((snapshot) => {
      // An install or toggle can finish while the initial IPC read is pending.
      skillsRequest.current += 1;
      setSkills(snapshot);
    });
    const bridge = window.opc?.skillPacks;
    const unsubChanged = bridge?.onChanged(setSkillPacks);
    const unsubProgress = bridge?.onProgress(setSkillPackProgress);
    const douyinBridge = window.opc?.douyin;
    const unsubDouyinChanged = douyinBridge?.onChanged(setDouyinStatus);
    const unsubDouyinProgress = douyinBridge?.onInstallProgress(setDouyinProgress);
    void load();
    return () => {
      skillsRequest.current += 1;
      unsubscribeSkills?.();
      unsubChanged?.();
      unsubProgress?.();
      unsubDouyinChanged?.();
      unsubDouyinProgress?.();
    };
  }, [load]);

  const agents = useMemo(() => catalog?.agents ?? [], [catalog]);
  const groups = useMemo(() => groupExtensions(agents), [agents]);
  const toolNames = useMemo(() => distinctToolNames(groups), [groups]);

  return {
    catalog,
    extensions,
    skills,
    skillPacks,
    skillPackProgress,
    error,
    extensionError,
    busyExtension,
    skillError,
    busySkill,
    skillPackError,
    busySkillPack,
    skillPackEnvBusy,
    douyinStatus,
    douyinSettings,
    douyinProgress,
    douyinBusy,
    douyinError,
    loading,
    load,
    toggleExtension,
    toggleSkill,
    toggleSkillPack,
    enableAllSkillPacks,
    prepareSkillPackEnv,
    upgradeSkillPackEnv,
    uninstallSkillPackEnv,
    toggleDouyin,
    installDouyin,
    upgradeDouyin,
    checkDouyinUpdate,
    uninstallDouyin,
    logoutDouyin,
    updateDouyinSettings,
    refreshSnapshots,
    agents,
    groups,
    toolNames,
  };
}
