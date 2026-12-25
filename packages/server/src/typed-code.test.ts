import { describe, expect, it } from 'vitest';
import { computerProof, deriveKey, makeTypedCode, phoneProof } from './typed-code';

describe('typed pairing code', () => {
  it('has eight random characters, then the end of the address', () => {
    expect(makeTypedCode('192.168.50.80', 8421, Buffer.from('0123456789', 'hex'))).toEqual({ secret: '04HMASW9', text: '04HMA-SW92G' });
    expect(makeTypedCode('10.0.0.255', 9000, Buffer.from('ffffffffff', 'hex')).text).toBe('ZZZZZ-ZZZ7Z:9000');
    expect(makeTypedCode('10.0.0.1', 8421).text).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{3}01$/);
    expect(makeTypedCode('10.0.0.1', 8421).text).not.toBe(makeTypedCode('10.0.0.1', 8421).text);
  });

  // The same values are checked against android/src/app/lyceum/Pairing.java by android/test/PairingCheck.java.
  it('derives the values the app derives', async () => {
    const key = await deriveKey('04HMASW9', Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'));
    expect([phoneProof(key, 'print'), computerProof(key, 'print', 'key')]).toMatchInlineSnapshot(`
      [
        "ewu2yQsWTXfN8OAEneeqaTTwjvAO1tOazOf7qvlJC3Y",
        "-RIFI7jiYNo_8anR35vbahDShxY31lgdtGLFRRnRiaU",
      ]
    `);
  });
});
