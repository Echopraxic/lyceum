import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react';

/** A tiny history-API router: the app has three kinds of page. */

const listeners = new Set<() => void>();

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (opts.replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  for (const fn of listeners) fn();
}

export function usePath(): string {
  const [path, setPath] = useState(() => location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    listeners.add(update);
    window.addEventListener('popstate', update);
    return () => {
      listeners.delete(update);
      window.removeEventListener('popstate', update);
    };
  }, []);
  return path;
}

export type Route =
  | { name: 'dashboard' }
  | { name: 'course'; courseId: string }
  | { name: 'item'; courseId: string; itemId: string }
  | { name: 'not-found' };

export function matchRoute(path: string): Route {
  const parts = path.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  if (parts.length === 0) return { name: 'dashboard' };
  if (parts[0] === 'course' && parts.length === 2) return { name: 'course', courseId: parts[1]! };
  if (parts[0] === 'course' && parts.length === 3) return { name: 'item', courseId: parts[1]!, itemId: parts[2]! };
  return { name: 'not-found' };
}

export const coursePath = (courseId: string) => `/course/${encodeURIComponent(courseId)}`;
export const itemPath = (courseId: string, itemId: string) => `${coursePath(courseId)}/${encodeURIComponent(itemId)}`;

export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(href);
  };
  return <a href={href} onClick={handle} {...rest} />;
}
