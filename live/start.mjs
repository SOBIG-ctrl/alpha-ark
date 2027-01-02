// Start the web remake with our teammates on its AI seats:  node live/start.mjs   (then open http://localhost:3000)
// --open opens the browser. Nothing of the remake is changed; its own `npm start` still runs it without them. PORT, SP_… and --room-code work as there.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const REPO = path.resolve(process.env.SP_REPO || path.join(ROOT, 'third_party', 'Stronghold-Protocol-r130'));
process.env.SP_REPO = REPO;
const R = (p) => import(pathToFileURL(path.join(REPO, p)).href);

/** startServer with the teammates' match module in every match host */
export async function startWithTeammates(opts = {}) {
  const { startServer } = await R('server/index.js');
  return startServer({ ...opts, matchHost: { ...opts.matchHost, matchModule: fileURLToPath(new URL('./match-module.mjs', import.meta.url)) } });
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const { roomCodeFromArgv } = await R('server/index.js'), { runMain } = await R('server/http/boot.js');
  const open = process.argv.includes('--open');
  await runMain(async () => {
    const srv = await startWithTeammates({ roomCode: roomCodeFromArgv() });
    if (open) (await R('scripts/open-browser.mjs')).openBrowser(`http://localhost:${srv.port}`);
    return srv;
  });
}
