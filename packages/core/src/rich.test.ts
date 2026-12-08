import { describe, expect, it } from 'vitest';
import { splitRich } from './rich';

describe('splitRich', () => {
  it('returns text alone', () => {
    expect(splitRich('What is $x$?')).toEqual([{ type: 'text', text: 'What is $x$?' }]);
  });

  it('separates CODE blocks from the text around them', () => {
    expect(splitRich('What does this print?\nCODE: python\nprint(1)\n  x = 2\nEND CODE\nAnswer as a number.')).toEqual([
      { type: 'text', text: 'What does this print?' },
      { type: 'code', lang: 'python', code: 'print(1)\n  x = 2' },
      { type: 'text', text: 'Answer as a number.' },
    ]);
  });

  it('allows a code block with no language and lower-case labels', () => {
    expect(splitRich('code:\na\nend code')).toEqual([{ type: 'code', lang: '', code: 'a' }]);
  });

  it('keeps an unclosed block as code to the end', () => {
    expect(splitRich('Q\nCODE: r\nx <- 1')).toEqual([
      { type: 'text', text: 'Q' },
      { type: 'code', lang: 'r', code: 'x <- 1' },
    ]);
  });
});
