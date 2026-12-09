import { useEffect, useRef } from 'react';
import { AppProvider } from './app-state';
import { Header } from './components/Header';
import { matchRoute, usePath } from './router';
import { CoursePage } from './screens/CoursePage';
import { Dashboard } from './screens/Dashboard';
import { ImportPage } from './screens/ImportPage';
import { NotFound } from './screens/NotFound';
import { ItemPage } from './screens/ReadingPage';
import { ResultsPage } from './screens/ResultsPage';
import { ReviewPage } from './screens/ReviewPage';
import { SettingsPage } from './screens/SettingsPage';
import { UpdateBar } from './components/UpdateBar';

function Routes() {
  const path = usePath();
  const route = matchRoute(path);
  const first = useRef(true);

  // After client-side navigation, move focus to the new page's heading for screen readers.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (route.name !== 'item') window.scrollTo({ top: 0 });
    const h = document.querySelector<HTMLElement>('main h1');
    if (h) {
      h.tabIndex = -1;
      h.focus({ preventScroll: true });
    }
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header current={route.name === 'add' ? 'add' : route.name === 'settings' ? 'settings' : route.name === 'item' || route.name === 'review' ? 'other' : 'courses'} />
      <UpdateBar hidden={route.name === 'item' || route.name === 'review' || route.name === 'attempt'} />
      {route.name === 'dashboard' ? (
        <Dashboard />
      ) : route.name === 'course' ? (
        <CoursePage courseId={route.courseId} view={route.view} />
      ) : route.name === 'item' ? (
        <ItemPage courseId={route.courseId} itemId={route.itemId} />
      ) : route.name === 'settings' ? (
        <SettingsPage />
      ) : route.name === 'add' ? (
        <ImportPage key={route.courseId ?? ''} courseId={route.courseId} />
      ) : route.name === 'review' ? (
        <ReviewPage key={`${route.courseId}/${route.itemId}`} courseId={route.courseId} itemId={route.itemId} />
      ) : route.name === 'attempt' ? (
        <ResultsPage courseId={route.courseId} itemId={route.itemId} attemptId={route.attemptId} />
      ) : (
        <NotFound />
      )}
    </>
  );
}

export function App() {
  return (
    <AppProvider>
      <Routes />
    </AppProvider>
  );
}
