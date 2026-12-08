import { useEffect } from 'react';
import { EmptyState } from '../components/States';
import { Link } from '../router';

export function NotFound({ what = 'page' }: { what?: 'page' | 'course' | 'reading' }) {
  useEffect(() => {
    document.title = 'Not found · Lyceum';
  }, []);
  const text =
    what === 'course'
      ? 'There is no course with this name. Its folder may have been renamed or removed.'
      : what === 'reading'
        ? 'This course has no reading with this ID. The course plan may have changed.'
        : 'There is nothing at this address.';
  return (
    <main id="main" className="page">
      <EmptyState title={`${what === 'page' ? 'Page' : what === 'course' ? 'Course' : 'Reading'} not found`}>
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
