import { describe, expect, it } from 'vitest';
import { splitMath } from './math';

describe('splitMath', () => {
  it('returns plain text unchanged', () => {
    expect(splitMath('No math here.')).toEqual([{ type: 'text', text: 'No math here.' }]);
  });

  it('finds inline math', () => {
    expect(splitMath('Which equals $P(A \\mid B)$?')).toEqual([
      { type: 'text', text: 'Which equals ' },
      { type: 'math', tex: 'P(A \\mid B)', display: false },
      { type: 'text', text: '?' },
    ]);
  });

  it('finds display math', () => {
    expect(splitMath('So $$x^2$$ holds.')).toEqual([
      { type: 'text', text: 'So ' },
      { type: 'math', tex: 'x^2', display: true },
      { type: 'text', text: ' holds.' },
    ]);
  });

  it('allows math that starts with a digit', () => {
    expect(splitMath('$0.98 \\times 0.2 = 0.196$; $0.01$.')).toEqual([
      { type: 'math', tex: '0.98 \\times 0.2 = 0.196', display: false },
      { type: 'text', text: '; ' },
      { type: 'math', tex: '0.01', display: false },
      { type: 'text', text: '.' },
    ]);
  });

  it('leaves currency alone', () => {
    expect(splitMath('It cost $5 and then $10 more.')).toEqual([{ type: 'text', text: 'It cost $5 and then $10 more.' }]);
    expect(splitMath('Between $5 and $ 6')).toEqual([{ type: 'text', text: 'Between $5 and $ 6' }]);
  });

  it('treats \\$ as a literal dollar sign', () => {
    expect(splitMath('Pay \\$3 for $x$')).toEqual([
      { type: 'text', text: 'Pay $3 for ' },
      { type: 'math', tex: 'x', display: false },
    ]);
  });

  it('keeps an unclosed dollar as text', () => {
    expect(splitMath('A lone $x and $$y')).toEqual([{ type: 'text', text: 'A lone $x and $$y' }]);
  });

  it('does not match math across a blank line', () => {
    expect(splitMath('$a\n\nb$')).toEqual([{ type: 'text', text: '$a\n\nb$' }]);
  });

  it('allows display math across single line breaks', () => {
    expect(splitMath('$$a\n+ b$$')).toEqual([{ type: 'math', tex: 'a\n+ b', display: true }]);
  });

  it('ignores empty math', () => {
    expect(splitMath('$$ $$ and $$')).toEqual([{ type: 'text', text: '$$ $$ and $$' }]);
  });
});
