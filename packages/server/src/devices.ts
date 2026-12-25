/** A short, coarse name for a device from its User-Agent, e.g. "Android · Chrome". Nothing identifying is kept. */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
      ? 'iPhone or iPad'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'Mac'
          : /CrOS/i.test(ua)
            ? 'Chromebook'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Unknown system';
  const browser = /LyceumApp/.test(ua) ? 'Lyceum app' : /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os} · ${browser}`;
}
