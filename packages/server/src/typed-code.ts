// The pairing code a learner can type, such as K7QXM-3PD52, for when scanning isn't possible.
//
// Eight characters are random (40 bits). The last two are the end of the computer's address,
// which the phone completes from its own, so nothing else has to be typed.
//
// The scanned code carries the certificate's fingerprint; a typed one is too short for that.
// Instead each side proves to the other that it knows the code, over the certificate the phone
// was shown. The code itself is never sent. Someone in the middle has a different certificate,
// so a passed-on proof fails, and guessing the code from it would have to happen while the
// phone waits: the key is slow to derive and salted by the phone, so it can't be prepared.
//
// android/src/app/lyceum/Pairing.java is the other side. typed-code.test.ts pins shared values.
import { createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O or U
const ROUNDS = 200_000;
/** The port the app assumes; another one is written after the code. */
const USUAL_PORT = 8421;
export const TYPED_TRIES = 5;

function encode(value: bigint, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++, value >>= 5n) out = ALPHABET[Number(value & 31n)] + out;
  return out;
}

/** A new code for the computer at this address. `secret` is the part that is proved. */
export function makeTypedCode(address: string, port: number, random: Buffer = randomBytes(5)): { secret: string; text: string } {
  const secret = encode(BigInt(`0x${random.toString('hex')}`), 8);
  const all = secret + encode(BigInt(address.split('.')[3]!), 2);
  return { secret, text: `${all.slice(0, 5)}-${all.slice(5)}${port === USUAL_PORT ? '' : `:${port}`}` };
}

export function deriveKey(secret: string, salt: Buffer): Promise<Buffer> {
  return promisify(pbkdf2)(secret, salt, ROUNDS, 32, 'sha256');
}

export const phoneProof = (key: Buffer, print: string) => createHmac('sha256', key).update(`lyceum phone\n${print}`).digest('base64url');
export const computerProof = (key: Buffer, print: string, phoneKey: string) => createHmac('sha256', key).update(`lyceum computer\n${print}\n${phoneKey}`).digest('base64url');

export function sameProof(a: string, b: string): boolean {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
