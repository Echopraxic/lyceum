// A self-signed certificate for the Wi-Fi listener. The phone app does not check names or
// authorities: it accepts exactly one certificate, whose fingerprint it read from the
// pairing code. So this only has to be a valid X.509 certificate with a key that stays here.
import { X509Certificate, createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

function der(tag: number, ...parts: Uint8Array[]): Buffer {
  const body = Buffer.concat(parts);
  const len = body.length;
  const head = len < 128 ? [tag, len] : len < 256 ? [tag, 0x81, len] : [tag, 0x82, len >> 8, len & 0xff];
  return Buffer.concat([Buffer.from(head), body]);
}

const seq = (...parts: Uint8Array[]) => der(0x30, ...parts);
/** ecdsa-with-SHA256, 1.2.840.10045.4.3.2 */
const ECDSA_SHA256 = seq(Buffer.from('06082a8648ce3d040302', 'hex'));
/** commonName, 2.5.4.3 */
const COMMON_NAME = Buffer.from('0603550403', 'hex');

/** GeneralizedTime, e.g. 20500101000000Z. */
const time = (d: Date) => der(0x18, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z', 'ascii'));

export interface KeyAndCert {
  key: string;
  cert: string;
}

export function makeCertificate(now: Date, years = 30): KeyAndCert {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  // A positive serial number with no leading zero byte.
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x40;
  const name = seq(der(0x31, seq(COMMON_NAME, der(0x0c, Buffer.from('Lyceum', 'utf8')))));
  const from = new Date(now.getTime() - 24 * 3600 * 1000);
  const to = new Date(now);
  to.setUTCFullYear(to.getUTCFullYear() + years);
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), // version 3
    der(0x02, serial),
    ECDSA_SHA256,
    name,
    seq(time(from), time(to)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const cert = seq(tbs, ECDSA_SHA256, der(0x03, Buffer.from([0]), sign('sha256', tbs, privateKey)));
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert: new X509Certificate(cert).toString() };
}

/** SHA-256 of the certificate, as the phone app compares it. */
export function fingerprint(certPem: string): string {
  return createHash('sha256').update(new X509Certificate(certPem).raw).digest('base64url');
}
