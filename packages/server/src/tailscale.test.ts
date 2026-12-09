import { describe, expect, it } from 'vitest';
import { tailscaleNameFromStatus } from './tailscale';

describe('tailscaleNameFromStatus', () => {
  it('reads and cleans the DNS name', () => {
    expect(tailscaleNameFromStatus(JSON.stringify({ Self: { DNSName: 'Study-PC.tail1a2b.ts.net.' } }))).toBe('study-pc.tail1a2b.ts.net');
  });
  it.each(['not json', '{}', JSON.stringify({ Self: { DNSName: '' } }), JSON.stringify({ Self: { DNSName: 'evil.example.com.' } }), JSON.stringify({ Self: { DNSName: 'a b.ts.net' } })])('rejects %s', (s) => {
    expect(tailscaleNameFromStatus(s)).toBeNull();
  });
});
