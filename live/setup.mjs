// Everything `node live/start.mjs` needs, on Windows, macOS or Linux (Node 22 or later, git):
//   node live/setup.mjs [--art <folder of a web remake you already have> | --beside] [--no-art]
//   node live/setup.mjs --no-game      only the placement model: the teammates play in a remake of your own (start.mjs --game)
// 1. the web remake at the commit the teammates were tested on, in third_party/Stronghold-Protocol-r130 (a copy of its own)
// 2. its npm packages    3. the author's placement model, in models/
// 4. the art, and your plugins: copied from --art (that folder is only read); the art still missing is downloaded by the remake's
//    own setup (about 720 MB in all). --beside: the folder is looked for next to this project (Stronghold-Protocol-dev first)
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
const args = process.argv.slice(2), own = args.includes('--art');
const hasArt = (d) => !!d && fs.existsSync(path.join(d, 'public', 'assets')) && fs.existsSync(path.join(d, 'server', 'index.js'));
let art = own ? args[args.indexOf('--art') + 1] : null;
if (args.includes('--beside')) {
  const up = path.dirname(path.resolve(ROOT)), names = fs.readdirSync(up).filter((n) => /^Stronghold-Protocol/i.test(n) && path.join(up, n) !== path.resolve(ROOT) && hasArt(path.join(up, n)));
  names.sort((a, b) => /-dev$/i.test(b) - /-dev$/i.test(a) || b.localeCompare(a, 'en', { numeric: true }));
  if (names.length) { art = path.join(up, names[0]); console.log(`art and plugins are copied from ${art} (only read)`); } else console.log(`no web remake with art in ${up}: the art will be downloaded`);
}
const stop = (s) => { console.error(`\n${s}`); process.exit(1); };
const run = (cmd, a, cwd) => { const r = spawnSync(cmd, a, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && cmd === 'npm' }); if (r.status !== 0) stop(`${cmd} ${a.join(' ')} failed${r.error ? `: ${r.error.message}` : ''}`); };
const head = () => String(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: D }).stdout || '').trim();

/** file by file (fs.cpSync fails on some non-ASCII names on Windows); a file that is there stays, and none is left half written */
let copied = 0;
function copy(from, to) {
  if (fs.statSync(from).isDirectory()) { fs.mkdirSync(to, { recursive: true }); for (const n of fs.readdirSync(from)) copy(path.join(from, n), path.join(to, n)); return; }
  if (fs.existsSync(to)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, `${to}.part`); fs.renameSync(`${to}.part`, to);
  if (++copied % 2000 === 0) console.log(`  ${copied} files`);
}

if (Number(process.versions.node.split('.')[0]) < 22) stop(`Node.js 22 or later is needed (this is ${process.version}): https://nodejs.org`);
if (spawnSync('git', ['--version']).status !== 0) stop('git is needed: https://git-scm.com');
if (own && !hasArt(art)) stop(`--art: ${art} is not a web remake with its art (public/assets, server/index.js)`);

const game = !args.includes('--no-game');
if (game) {
  console.log('1/4 the web remake');
  if (!fs.existsSync(path.join(D, '.git'))) { fs.mkdirSync(D, { recursive: true }); run('git', ['init', '-q'], D); run('git', ['remote', 'add', 'origin', URL_], D); }
  if (head() !== COMMIT) { run('git', ['fetch', '-q', '--depth', '1', 'origin', COMMIT], D); run('git', ['-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', 'FETCH_HEAD'], D); }
  if (head() !== COMMIT) stop(`the remake is at ${head()}, not ${COMMIT}`);

  console.log('2/4 its packages');
  if (!fs.existsSync(path.join(D, 'node_modules', 'ws'))) run('npm', ['ci', '--no-audit', '--no-fund'], D);
}

console.log('3/4 the placement model');
const sha = (b) => createHash('sha256').update(b).digest('hex');
if (!fs.existsSync(MODEL) || sha(fs.readFileSync(MODEL)) !== MODEL_SHA) {
  const r = await fetch(MODEL_URL).catch((e) => stop(`download failed: ${e.message}. Save ${MODEL_URL} as ${MODEL} and run this again.`));
  const b = Buffer.from(await r.arrayBuffer());
  if (sha(b) !== MODEL_SHA) stop(`the download of ${MODEL_URL} is not the expected file (HTTP ${r.status}). Save it as ${MODEL} and run this again.`);
  fs.mkdirSync(path.dirname(MODEL), { recursive: true }); fs.writeFileSync(MODEL, b);
}

if (!game || args.includes('--no-art')) console.log('4/4 the art: skipped');
else {
  console.log('4/4 the art');
  if (art) {
    // what is already here stays; a linked folder is copied as files. Of .cache only the download records (no update state)
    const plugins = fs.existsSync(path.join(art, 'plugins')) ? fs.readdirSync(path.join(art, 'plugins')).filter((n) => !['README.md', 'AGENTS.md', '_template', '_dist', '_moved'].includes(n)).map((n) => `plugins/${n}`) : [];
    for (const p of ['public/assets', 'public/fonts', 'data/local-assets.json', 'data/local-fx.json', '.cache/assets-ledger.json', '.cache/gamedata', '.cache/ark-models', ...plugins]) {
      if (fs.existsSync(path.join(art, p))) copy(path.join(art, p), path.join(D, p));
    }
    console.log(`${copied} files copied${plugins.length ? `, with ${plugins.length} plugin folder(s) / file(s): ${plugins.map((x) => x.slice(8)).join(', ')}` : ''}`);
  }
  run('npm', ['run', 'setup', '--', '--no-local', '--no-scenes'], D);
}
console.log(game ? '\nReady:  node live/start.mjs --open' : '\nReady:  node live/start.mjs --game <your web remake> --check --open');
