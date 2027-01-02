// Start the web remake with our teammates on its AI seats:  node live/start.mjs [--game <folder>] [--check] [--open]
//   --game   the web remake to run (a dev checkout with its packages installed); default: the one live/setup.mjs made
//   --check  first play a room to its first prep on another port (about 15 s). When that fails (an update of the remake the
//            teammates do not fit), the remake is started without them, and says so
//   --open   open the browser
// Nothing of the remake is changed; its own start still runs it without them. PORT, SP_… and --room-code work as there.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url)), here = (f) => fileURLToPath(new URL(f, import.meta.url));
const main = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
const game = main && process.argv.includes('--game') ? process.argv[process.argv.indexOf('--game') + 1] : null;
export const REPO = path.resolve(game || process.env.SP_REPO || path.join(ROOT, 'third_party', 'Stronghold-Protocol-r130'));
process.env.SP_REPO = REPO;
const R = (p) => import(pathToFileURL(path.join(REPO, p)).href);

/** startServer with the teammates' match module in every match host */
export async function startWithTeammates(opts = {}) {
  const { startServer } = await R('server/index.js');
  const srv = await startServer({ ...opts, matchHost: { ...opts.matchHost, matchModule: here('./match-module.mjs') } });
  // the match log names the room's plugins; a match process is not told them
  for (const h of [srv.lobby?.hosts, srv.lobby?.versionHosts]) if (typeof h?.create === 'function') {
    const create = h.create.bind(h), of = (code) => { try { return (srv.lobby.rooms.get(code)?.content?.plugins || []).map(({ id, version, class: c }) => ({ id, version, class: c })); } catch { return null; } };
    h.create = (cs, o) => {
      const match = create(cs, o), post = match._post;
      if (typeof post === 'function') match._post = function (x) { return post.call(this, x?.type === 'create' ? { ...x, opts: { ...x.opts, livePlugins: of(o.roomCode) } } : x); };
      return match;
    };
  }
  return srv;
}
if (main) {
  let fit = true;
  if (process.argv.includes('--check')) {
    console.log('checking the AI teammates on this version / 正在檢查 AI 隊友與這一版是否相容…');
    const r = spawnSync(process.execPath, ['--test', '--test-name-pattern', 'first prep', here('./server.test.mjs')], { encoding: 'utf8', env: process.env, timeout: 180000 });
    fit = r.status === 0;
    console.log(fit ? 'AI 隊友：可以使用 / the teammates fit' : `${r.stdout || ''}${r.stderr || ''}\n**** AI 隊友和這一版不相容：這次用遊戲內建的 AI 啟動。請把上面的訊息交給訓練 AI 隊友的對話。\n**** The teammates do not fit this version: starting without them.`);
  }
  const { roomCodeFromArgv, startServer } = await R('server/index.js'), { runMain } = await R('server/http/boot.js');
  await runMain(async () => {
    const srv = await (fit ? startWithTeammates : startServer)({ roomCode: roomCodeFromArgv() });
    if (process.argv.includes('--open')) (await R('scripts/open-browser.mjs')).openBrowser(`http://localhost:${srv.port}`);
    return srv;
  });
}
