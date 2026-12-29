/**
 * 前端轻量级中英国际化上下文（零外部依赖、类型安全）
 * - 默认使用中文（zh），支持手动切换为英文（en）
 * - 支持 localStorage 持久化用户切换的语言偏好
 * - 自动同步 document.documentElement.lang 属性
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { en } from './en.ts';
import { zh } from './zh.ts';
import type { Translations } from './zh.ts';

export type Locale = 'zh' | 'en';

const STORAGE_KEY_LOCALE = 'cf_launchpad_lang_v1';

const DICTIONARIES: Record<Locale, Translations> = { zh, en };

/** 生成点分路径键名联合类型（保证所有 t('section.key') 调用受 TypeScript 检查） */
type DotPath<T> = {
  [K in keyof T & string]: T[K] extends Record<string, string>
    ? `${K}.${keyof T[K] & string}`
    : never;
}[keyof T & string];

export type TranslationKey = DotPath<Translations>;

/** 检测初始界面语言（未手动切换时默认使用中文） */
function detectInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_LOCALE);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // 忽略隐私模式或禁用存储异常
  }
  return 'zh';
}

/** 已知后端框架名称的英文展示映射 */
const FRAMEWORK_EN_MAP: Record<string, string> = {
  纯静态网页: 'Static Web App',
  'Node / 前端构建工程': 'Node / Frontend Build',
  '纯静态 HTML': 'Static HTML',
};

/** 已知后端探测提示信息的英文展示映射 */
const DETECT_NOTE_EN_RULES: Array<{ match: RegExp; render: (m: RegExpMatchArray) => string }> = [
  {
    match: /^检测到 Worker 入口，推荐使用「自动注入 GitHub Actions」在云端自动完成构建与发布。$/,
    render: () =>
      'Worker entry detected. Recommended: "Inject GitHub Actions" to automatically build and publish in the cloud.',
  },
  {
    match: /^检测到 Astro 项目，默认构建目录为 dist。$/,
    render: () => 'Astro project detected; default build output directory is dist.',
  },
  {
    match: /^检测到 @opennextjs\/cloudflare，已适配 Workers 输出目录。$/,
    render: () => '@opennextjs/cloudflare detected; output directory adapted for Workers.',
  },
  {
    match: /^若使用 Next\.js 静态导出，请确保 next\.config 中已启用 output: "export"。$/,
    render: () => 'For Next.js static export, ensure output: "export" is enabled in next.config.',
  },
  {
    match: /^检测到原生 _worker\.js，可使用「纯静态\/产物云端直传」3 秒直接上线！$/,
    render: () =>
      'Native _worker.js detected; use "Direct Static Upload" to go live in seconds!',
  },
  {
    match: /^纯静态仓库无需构建步骤，推荐直接选用「纯静态\/产物云端直传」即时上线。$/,
    render: () =>
      'Pure static repository requires no build step; "Direct Static Upload" is recommended for instant launch.',
  },
  {
    match: /^检测到 (.+)，已自动建议创建 D1 数据库并在工作流中添加远程建表步骤。$/,
    render: (m) =>
      `Detected ${m[1]}; auto-suggested creating a D1 database with a remote schema migration step.`,
  },
];

/** 根据当前语言本地化框架显示名称 */
export function localizeFrameworkName(framework: string, locale: Locale): string {
  if (locale === 'zh') return framework;
  return FRAMEWORK_EN_MAP[framework] || framework;
}

/** 根据当前语言本地化探测备注信息 */
export function localizeDetectNote(note: string, locale: Locale): string {
  if (locale === 'zh') return note;
  for (const rule of DETECT_NOTE_EN_RULES) {
    const matched = note.match(rule.match);
    if (matched) return rule.render(matched);
  }
  return note;
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => detectInitialLocale());

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(STORAGE_KEY_LOCALE, next);
    } catch {
      // 忽略存储异常
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'zh' ? 'en' : 'zh');
  }, [locale, setLocale]);

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  }, [locale]);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>): string => {
      const [section, item] = key.split('.') as [keyof Translations, string];
      const dict = DICTIONARIES[locale] as Record<string, Record<string, string>>;
      const fallbackDict = DICTIONARIES.zh as Record<string, Record<string, string>>;
      let text = dict[section]?.[item] ?? fallbackDict[section]?.[item] ?? key;

      if (vars) {
        for (const [varName, varVal] of Object.entries(vars)) {
          text = text.replaceAll(`{{${varName}}}`, String(varVal));
        }
      }
      return text;
    },
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, toggleLocale, t }),
    [locale, setLocale, toggleLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return ctx;
}
