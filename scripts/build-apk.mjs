// Build the Android app: node scripts/build-apk.mjs [--debug]
// Uses the Android command-line tools directly (no Gradle, no libraries):
//   web app + android/ -> aapt2 -> javac -> d8 -> zipalign -> apksigner -> android/dist/lyceum.apk
//
// Needs a JDK (17 or later) and the Android SDK with platforms;android-35 and build-tools;35.0.1.
// Looked for in JAVA_HOME and ANDROID_HOME, then in the Lyceum tools folder (see DECISIONS.md).
//
// The signing key is made on first use in data/android/. Keep it: Android only installs an
// update over the app if it is signed with the same key.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWeb } from './build.mjs';

const API = 35;
const BUILD_TOOLS = '35.0.1';
const MIN_API = 26;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const debug = process.argv.includes('--debug');
const win = process.platform === 'win32';
const tools = join(process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), 'Lyceum');
const pick = (what, ...places) => {
  const hit = places.find((p) => p && existsSync(p));
  if (!hit) throw new Error(`${what} was not found. Looked in: ${places.filter(Boolean).join(', ')}`);
  return hit;
};
const exe = (name) => (win ? `${name}.exe` : name);
const jdk = pick('A Java JDK', process.env.JAVA_HOME, join(tools, 'jdk'));
const sdk = pick('The Android SDK', process.env.ANDROID_HOME, join(tools, 'android-sdk'));
const bt = pick(`Android build tools ${BUILD_TOOLS}`, join(sdk, 'build-tools', BUILD_TOOLS));
const platform = pick(`Android platform ${API}`, join(sdk, 'platforms', `android-${API}`, 'android.jar'));
const java = join(jdk, 'bin', exe('java'));

function run(cmd, args, cwd = root) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, JAVA_HOME: jdk, PATH: `${join(jdk, 'bin')}${delimiter}${process.env.PATH}` } });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} failed:\n${r.stdout}${r.stderr}`);
  return r.stdout;
}

const src = join(root, 'android');
const out = join(src, 'dist');
const tmp = join(out, 'build');
rmSync(tmp, { recursive: true, force: true });
for (const d of ['add/assets', 'classes', 'res/mipmap-xxxhdpi']) mkdirSync(join(tmp, d), { recursive: true });

console.log('Building the web app…');
buildWeb();
const dist = join(root, 'packages/web/dist');
cpSync(dist, join(tmp, 'add/assets/web'), { recursive: true, filter: (f) => !/\.map$|KaTeX_[^\\/]*\.(woff|ttf)$/.test(f) });
cpSync(join(src, 'res'), join(tmp, 'res'), { recursive: true });
copyFileSync(join(root, 'packages/web/public/icon-192.png'), join(tmp, 'res/mipmap-xxxhdpi/icon.png'));

console.log('Packaging…');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version ?? JSON.parse(readFileSync(join(root, 'packages/web/package.json'), 'utf8')).version;
// Android wants a number that only grows: minutes since 1970 fits until the year 6000.
const versionCode = Math.floor(Date.now() / 60000);
run(join(bt, exe('aapt2')), ['compile', '--dir', join(tmp, 'res'), '-o', join(tmp, 'res.zip')]);
run(join(bt, exe('aapt2')), [
  'link', '-o', join(tmp, 'base.apk'), '-I', platform, '--manifest', join(src, 'AndroidManifest.xml'),
  '--min-sdk-version', String(MIN_API), '--target-sdk-version', String(API), '--version-code', String(versionCode), '--version-name', version,
  ...(debug ? ['--debug-mode'] : []), join(tmp, 'res.zip'),
]);
const files = (dir) => readdirSync(dir, { recursive: true }).map((f) => join(dir, f)).filter((f) => statSync(f).isFile());
run(join(jdk, 'bin', exe('javac')), ['-nowarn', '-Xlint:-options', '-source', '17', '-target', '17', '-encoding', 'UTF-8', '-classpath', platform, '-d', join(tmp, 'classes'), ...files(join(src, 'src'))]);
// The phone's half of typed pairing codes must match the server's.
mkdirSync(join(tmp, 'check'));
run(join(jdk, 'bin', exe('javac')), ['-encoding', 'UTF-8', '-d', join(tmp, 'check'), join(src, 'src/app/lyceum/Pairing.java'), join(src, 'test/PairingCheck.java')]);
run(java, ['-cp', join(tmp, 'check'), 'app.lyceum.PairingCheck']);
run(java, ['-cp', join(bt, 'lib/d8.jar'), 'com.android.tools.r8.D8', debug ? '--debug' : '--release', '--min-api', String(MIN_API), '--lib', platform, '--output', join(tmp, 'add'), ...files(join(tmp, 'classes'))]);
// The web files go in with the code here, not through aapt2 -A: on Windows aapt2 writes their
// paths with backslashes, and Android then can't find them.
run(join(jdk, 'bin', exe('jar')), ['--update', '--no-manifest', '--file', join(tmp, 'base.apk'), '-C', join(tmp, 'add'), 'classes.dex', '-C', join(tmp, 'add'), 'assets']);
run(join(bt, exe('zipalign')), ['-f', '-p', '4', join(tmp, 'base.apk'), join(tmp, 'aligned.apk')]);

const keyDir = join(process.env.LYCEUM_DATA ?? join(root, 'data'), 'android');
const key = join(keyDir, 'signing-key.p12');
const pass = join(keyDir, 'signing-password.txt');
if (!existsSync(key)) {
  mkdirSync(keyDir, { recursive: true });
  writeFileSync(pass, randomBytes(24).toString('hex'), { mode: 0o600 });
  run(join(jdk, 'bin', exe('keytool')), ['-genkeypair', '-keystore', key, '-storetype', 'PKCS12', '-storepass:file', pass, '-alias', 'lyceum', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '18250', '-dname', 'CN=Lyceum']);
  console.log(`Made a signing key in ${keyDir}. Back up that folder: updates need the same key.`);
}
const apk = join(out, debug ? 'lyceum-debug.apk' : 'lyceum.apk');
run(java, ['-jar', join(bt, 'lib/apksigner.jar'), 'sign', '--ks', key, '--ks-key-alias', 'lyceum', '--ks-pass', `file:${pass}`, '--out', apk, join(tmp, 'aligned.apk')]);
run(java, ['-jar', join(bt, 'lib/apksigner.jar'), 'verify', apk]);
rmSync(tmp, { recursive: true, force: true });
rmSync(`${apk}.idsig`, { force: true });
console.log(`Built ${apk} (${(statSync(apk).size / 1e6).toFixed(1)} MB).`);
