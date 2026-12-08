import katex from 'katex';
import { Fragment, useMemo } from 'react';
import { splitMath, splitRich } from '@lyceum/core';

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

/**
 * Question text, options, explanations and model answers: text with math, plus
 * CODE ... END CODE blocks. `inline` keeps a single text block in a span (for option labels).
 */
export function Rich({ text, inline = false }: { text: string; inline?: boolean }) {
  const blocks = useMemo(() => splitRich(text), [text]);
  if (inline && blocks.length === 1 && blocks[0]!.type === 'text') return <MathText text={blocks[0]!.text} />;
  return (
    <div className="rich">
      {blocks.map((b, i) =>
        b.type === 'code' ? (
          <CodeBlock key={i} lang={b.lang} code={b.code} />
        ) : (
          <p key={i}>
            <MathText text={b.text} />
          </p>
        ),
      )}
    </div>
  );
}
