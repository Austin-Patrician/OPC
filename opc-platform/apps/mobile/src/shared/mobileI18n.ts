import { useRemote } from '../app/RemoteContext';
import {
  resolveMobileLanguage,
  type MobileLanguage,
  type MobileSpeechLanguage,
  type ResolvedMobileLanguage,
} from '../styles/mobileAppearance';

export {
  resolveMobileLanguage,
  type MobileLanguage,
  type MobileSpeechLanguage,
  type ResolvedMobileLanguage,
};

/**
 * Lightweight i18n helper bound to Buddy Mobile's active language preference.
 * Reads `prefs?.language` defensively so isolated component tests stay safe.
 */
export function useMobileI18n(): {
  lang: ResolvedMobileLanguage;
  isEn: boolean;
  t: (zh: string, en: string) => string;
} {
  const remote = useRemote();
  const lang = resolveMobileLanguage(remote?.prefs?.language ?? 'system');
  const isEn = lang === 'en-US';
  return {
    lang,
    isEn,
    t: (zh: string, en: string) => (isEn ? en : zh),
  };
}
