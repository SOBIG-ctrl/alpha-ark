// Everything `node live/start.mjs` needs, on Windows, macOS or Linux (Node 22 or later, git):
//   node live/setup.mjs [--art <folder of a web remake you already have>] [--no-art]
// 1. the web remake at the commit the teammates were tested on, in third_party/Stronghold-Protocol-r130 (a copy of its own)
// 2. its npm packages    3. the author's placement model, in models/
// 4. the art: copied from --art (that folder is only read), the rest downloaded by the remake's own setup (about 720 MB in all)
// Steps already done are skipped: run it again after an interruption.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url)), D = path.join(ROOT, 'third_party', 'Stronghold-Protocol-r130');
const URL_ = 'https://github.com/sganggs/Stronghold-Protocol', COMMIT = '9a1ffcc4aa0de0067794478abfefd9653a1b6f4b';
const MODEL = path.join(ROOT, 'models', 'placement-v0.2.0.genrs'), MODEL_SHA = 'f97cef538b69e0e194a7924ef482cf2c3ec282c14700ec036704024c09bfa82a';
const MODEL_URL = 'https://github.com/Archettto/alpha-ark/releases/download/v0.3.2/placement-v0.2.0.genrs';
const args = process.argv.slice(2), art = args.includes('--art') ? args[args.indexOf('--art') + 1] : null;
const stop = (s) => { console.error(`\n${s}`); process.exit(1); };
const run = (cmd, a, cwd) => { const r = spawnSync(cmd, a, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && cmd === 'npm' }); if (r.status !== 0) stop(`${cmd} ${a.join(' ')} failed${r.error ? `: ${r.error.message}` : ''}`); };
const head = () => String(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: D }).stdout || '').trim();

if (Number(process.versions.node.split('.')[0]) < 22) stop(`Node.js 22 or later is needed (this is ${process.version}): https://nodejs.org`);
if (spawnSync('git', ['--version']).status !== 0) stop('git is needed: https://git-scm.com');
if (args.includes('--art') && !fs.existsSync(path.join(art || '', 'public', 'assets'))) stop(`--art: no public/assets folder in ${art}`);

console.log('1/4 the web remake');
if (!fs.existsSync(path.join(D, '.git'))) { fs.mkdirSync(D, { recursive: true }); run('git', ['init', '-q'], D); run('git', ['remote', 'add', 'origin', URL_], D); }
if (head() !== COMMIT) { run('git', ['fetch', '-q', '--depth', '1', 'origin', COMMIT], D); run('git', ['-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', 'FETCH_HEAD'], D); }
if (head() !== COMMIT) stop(`the remake is at ${head()}, not ${COMMIT}`);

console.log('2/4 its packages');
if (!fs.existsSync(path.join(D, 'node_modules', 'ws'))) run('npm', ['ci', '--no-audit', '--no-fund'], D);

console.log('3/4 the placement model');
const sha = (b) => createHash('sha256').update(b).digest('hex');
if (!fs.existsSync(MODEL) || sha(fs.readFileSync(MODEL)) !== MODEL_SHA) {
  const r = await fetch(MODEL_URL).catch((e) => stop(`download failed: ${e.message}. Save ${MODEL_URL} as ${MODEL} and run this again.`));
  const b = Buffer.from(await r.arrayBuffer());
  if (sha(b) !== MODEL_SHA) stop(`the download of ${MODEL_URL} is not the expected file (HTTP ${r.status}). Save it as ${MODEL} and run this again.`);
  fs.mkdirSync(path.dirname(MODEL), { recursive: true }); fs.writeFileSync(MODEL, b);
}

if (args.includes('--no-art')) console.log('4/4 the art: skipped');
else {
  console.log('4/4 the art');
  if (art) for (const p of ['public/assets', 'public/fonts', 'data/local-assets.json', 'data/local-fx.json']) if (fs.existsSync(path.join(art, p))) fs.cpSync(path.join(art, p), path.join(D, p), { recursive: true, force: false });
  run('npm', ['run', 'setup', '--', '--no-local', '--no-scenes'], D);
}
console.log('\nReady:  node live/start.mjs   and open http://localhost:3000');
