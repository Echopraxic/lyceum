import { describe, expect, it } from 'vitest';
import { doiFromLink, titlesMatch } from './sources';

describe('doiFromLink', () => {
  it.each([
    ['https://doi.org/10.1037/0033-295X.84.3.231', '10.1037/0033-295x.84.3.231'],
    ['http://dx.doi.org/10.3386/w14465', '10.3386/w14465'],
    ['doi:10.1111/j.1540-6261.1993.tb04702.x', '10.1111/j.1540-6261.1993.tb04702.x'],
    ['DOI: 10.2307/1913236.', '10.2307/1913236'],
    ['10.2307/1913236', '10.2307/1913236'],
    ['https://doi.org/10.1002/(SICI)1099-1255(199609)11:5%3C519::AID-JAE418%3E3.0.CO;2-6', '10.1002/(sici)1099-1255(199609)11:5<519::aid-jae418>3.0.co;2-6'],
  ])('reads %s', (link, doi) => {
    expect(doiFromLink(link)).toBe(doi);
  });
  it.each(['https://www.learncpp.com/', 'not available', '', 'https://example.com/10.1234'])('ignores %j', (link) => {
    expect(doiFromLink(link)).toBeNull();
  });
});

describe('titlesMatch', () => {
  it('compares loosely', () => {
    expect(titlesMatch('Returns to Buying Winners and Selling Losers', 'Returns to Buying Winners and Selling Losers: Implications for Stock Market Efficiency')).toBe(true);
    expect(titlesMatch('The pricing of options & corporate liabilities', 'The Pricing of Options and Corporate Liabilities')).toBe(true);
    expect(titlesMatch('Judgment under uncertainty: heuristics and biases', 'Judgment under Uncertainty: Heuristics and Biases.')).toBe(true);
    expect(titlesMatch('Optimal execution of portfolio transactions', 'A theory of the term structure of interest rates')).toBe(false);
    expect(titlesMatch('Momentum', 'Momentum crashes')).toBe(false);
    expect(titlesMatch('', 'Anything')).toBe(false);
  });
});
