// Light, dark or follow the system: chosen per device in Settings, never synced.
export type Theme = 'system' | 'light' | 'dark';
const KEY = 'lyceum-theme';

export function storedTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}

const media = () => window.matchMedia?.('(prefers-color-scheme: dark)');
let following: MediaQueryList | null = null;
const onSystemChange = () => apply('system');

function apply(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && !!media()?.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#151816' : '#FBF9F4'));
  window.LyceumAndroid?.theme(dark);
}

export function applyTheme(theme: Theme) {
  following?.removeEventListener('change', onSystemChange);
  following = null;
  apply(theme);
  if (theme === 'system') {
    following = media() ?? null;
    following?.addEventListener('change', onSystemChange);
  }
}

export function setTheme(theme: Theme) {
  try {
    if (theme === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // Private mode: the choice lasts for this visit.
  }
  applyTheme(theme);
}
