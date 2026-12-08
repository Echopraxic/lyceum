import katex from 'katex';
import { Fragment, useMemo } from 'react';
import { splitMath } from '@lyceum/core';

function renderTex(tex: string, display: boolean): string {
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'htmlAndMathml', strict: 'ignore' });
}

function Lines({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {line}
        </Fragment>
      ))}
    </>
  );
}

/** Text with $inline$ and $$display$$ LaTeX. KaTeX output is generated from the TeX, never raw HTML. */
export function MathText({ text }: { text: string }) {
  const segments = useMemo(() => splitMath(text), [text]);
  return (
    <>
      {segments.map((s, i) =>
        s.type === 'text' ? (
          <Lines key={i} text={s.text} />
        ) : (
          <span
            key={i}
            className={s.display ? 'math-display' : 'math-inline'}
            // KaTeX escapes the TeX it renders (trust is off by default).
            dangerouslySetInnerHTML={{ __html: renderTex(s.tex, s.display) }}
          />
        ),
      )}
    </>
  );
}

export function CodeBlock({ lang, code }: { lang: string; code: string }) {
  return (
    <pre tabIndex={0} aria-label={lang ? `${lang} code` : 'Code'}>
      <code data-lang={lang || undefined}>{code}</code>
    </pre>
  );
}
