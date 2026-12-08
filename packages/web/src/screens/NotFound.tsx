import { useEffect } from 'react';
import { EmptyState } from '../components/States';
import { Link } from '../router';

const TEXT = {
  page: ['Page not found', 'There is nothing at this address.'],
  course: ['Course not found', 'There is no course with this name. Its folder may have been renamed or removed.'],
  item: ['Item not found', 'This course has nothing with this ID. The course plan may have changed.'],
  attempt: ['Attempt not found', 'There is no attempt with this ID on this device. If you took it on another device, it appears after the next sync.'],
} as const;

export function NotFound({ what = 'page' }: { what?: keyof typeof TEXT }) {
  const [title, text] = TEXT[what];
  useEffect(() => {
    document.title = `${title} · Lyceum`;
  }, [title]);
  return (
    <main id="main" className="page">
      <EmptyState title={title}>
        <p>{text}</p>
        <p>
          <Link className="button" href="/">
            Back to your courses
          </Link>
        </p>
      </EmptyState>
    </main>
  );
}
