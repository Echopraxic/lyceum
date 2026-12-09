import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react';

/** A tiny history-API router: the app has three kinds of page. */

const listeners = new Set<() => void>();

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (opts.replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  for (const fn of listeners) fn();
}

/** The current path and query, e.g. "/course/x?view=grades". */
export function usePath(): string {
  const [path, setPath] = useState(() => location.pathname + location.search);
  useEffect(() => {
    const update = () => setPath(location.pathname + location.search);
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
  | { name: 'course'; courseId: string; view: 'items' | 'grades' }
  | { name: 'item'; courseId: string; itemId: string }
  | { name: 'attempt'; courseId: string; itemId: string; attemptId: string }
  | { name: 'add'; courseId: string | null }
  | { name: 'review'; courseId: string; itemId: string }
  | { name: 'settings' }
  | { name: 'not-found' };

export function matchRoute(full: string): Route {
  const [path = '', search = ''] = full.split('?');
  const view = new URLSearchParams(search).get('view') === 'grades' ? 'grades' : 'items';
  const parts = path.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  if (parts.length === 0) return { name: 'dashboard' };
  if (parts[0] === 'settings' && parts.length === 1) return { name: 'settings' };
  if (parts[0] === 'add' && parts.length === 1) return { name: 'add', courseId: new URLSearchParams(search).get('course') || null };
  if (parts[0] === 'course' && parts.length === 4 && parts[3] === 'review') return { name: 'review', courseId: parts[1]!, itemId: parts[2]! };
  if (parts[0] === 'course' && parts.length === 2) return { name: 'course', courseId: parts[1]!, view };
  if (parts[0] === 'course' && parts.length === 3) return { name: 'item', courseId: parts[1]!, itemId: parts[2]! };
  if (parts[0] === 'course' && parts.length === 5 && parts[3] === 'attempt')
    return { name: 'attempt', courseId: parts[1]!, itemId: parts[2]!, attemptId: parts[4]! };
  return { name: 'not-found' };
}

export const coursePath = (courseId: string) => `/course/${encodeURIComponent(courseId)}`;
export const itemPath = (courseId: string, itemId: string) => `${coursePath(courseId)}/${encodeURIComponent(itemId)}`;
export const gradesPath = (courseId: string) => `${coursePath(courseId)}?view=grades`;
export const attemptPath = (courseId: string, itemId: string, attemptId: string) =>
  `${itemPath(courseId, itemId)}/attempt/${encodeURIComponent(attemptId)}`;

export const addPath = (courseId?: string) => (courseId ? `/add?course=${encodeURIComponent(courseId)}` : '/add');
export const reviewPath = (courseId: string, itemId: string) => `${itemPath(courseId, itemId)}/review`;

export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(href);
  };
  return <a href={href} onClick={handle} {...rest} />;
}
