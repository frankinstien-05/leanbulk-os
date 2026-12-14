export interface ThemePalette {
  mode: 'light' | 'dark';
  canvas: string;
  surface: string;
  subtle: string;
  borderInk: string;
  textPrimary: string;
  textMuted: string;
  accentPrimary: string;
  accentPrimaryFg: string;
  signalSuccess: string;
  signalWarn: string;
  signalDanger: string;
  fontHeadline: string;
  fontBody: string;
  fontMono: string;
}

const LIGHT_FALLBACK: ThemePalette = {
  mode: 'light',
  canvas: '#F5F3EE',
  surface: '#FFFFFF',
  subtle: '#EDEAE2',
  borderInk: '#1A1917',
  textPrimary: '#141413',
  textMuted: '#5C5A54',
  accentPrimary: '#D9381E',
  accentPrimaryFg: '#FFFFFF',
  signalSuccess: '#1C6E42',
  signalWarn: '#B86B00',
  signalDanger: '#C62828',
  fontHeadline: '"Space Grotesk", ui-sans-serif, system-ui, sans-serif',
  fontBody: '"Inter", ui-sans-serif, system-ui, sans-serif',
  fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
};

const DARK_FALLBACK: ThemePalette = {
  mode: 'dark',
  canvas: '#121210',
  surface: '#1A1A17',
  subtle: '#24231F',
  borderInk: '#3A3832',
  textPrimary: '#F2EFE9',
  textMuted: '#A39F95',
  accentPrimary: '#FF5436',
  accentPrimaryFg: '#121210',
  signalSuccess: '#34D399',
  signalWarn: '#FBBF24',
  signalDanger: '#F87171',
  fontHeadline: '"Space Grotesk", ui-sans-serif, system-ui, sans-serif',
  fontBody: '"Inter", ui-sans-serif, system-ui, sans-serif',
  fontMono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
};

export function resolveSystemDarkPreference(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveEffectiveThemeMode(themeMode: 'light' | 'dark' | 'system'): 'light' | 'dark' {
  if (themeMode === 'dark') return 'dark';
  if (themeMode === 'system') {
    return resolveSystemDarkPreference() ? 'dark' : 'light';
  }
  return 'light';
}

export function getLiveThemeTokens(): ThemePalette {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return LIGHT_FALLBACK;
  }
  const root = document.documentElement;
  const isDark = root.classList.contains('dark');
  const fallback = isDark ? DARK_FALLBACK : LIGHT_FALLBACK;
  const styles = window.getComputedStyle(root);
  const bodyStyles = document.body ? window.getComputedStyle(document.body) : styles;

  const readVar = (name: string, fb: string): string => {
    const val = styles.getPropertyValue(name).trim();
    return val || fb;
  };

  const bodyFont = bodyStyles.fontFamily?.trim() || fallback.fontBody;

  return {
    mode: isDark ? 'dark' : 'light',
    canvas: readVar('--bg-canvas', fallback.canvas),
    surface: readVar('--bg-surface', fallback.surface),
    subtle: readVar('--bg-subtle', fallback.subtle),
    borderInk: readVar('--border-ink', fallback.borderInk),
    textPrimary: readVar('--text-primary', fallback.textPrimary),
    textMuted: readVar('--text-muted', fallback.textMuted),
    accentPrimary: readVar('--accent-primary', fallback.accentPrimary),
    accentPrimaryFg: readVar('--accent-primary-fg', fallback.accentPrimaryFg),
    signalSuccess: readVar('--signal-success', fallback.signalSuccess),
    signalWarn: readVar('--signal-warn', fallback.signalWarn),
    signalDanger: readVar('--signal-danger', fallback.signalDanger),
    fontHeadline: bodyFont,
    fontBody: bodyFont,
    fontMono: fallback.fontMono,
  };
}
