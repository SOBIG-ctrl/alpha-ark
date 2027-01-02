// The placement generator (gen.wasm, built by gen-wasm/ from engine/src/gen.rs) in the calling thread:
//   const gen = loadGen(bundlePath); gen.respond({ state, seed, mode: 'b' }) → { plan, src, fallback, … }
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const WASM = fileURLToPath(new URL('./gen.wasm', import.meta.url));
let mod = null;

export function loadGen(bundle, wasm = WASM) {
  mod ??= new WebAssembly.Module(fs.readFileSync(wasm));
  const x = new WebAssembly.Instance(mod, {}).exports;
  const send = (buf) => { const p = x.alloc(buf.length); new Uint8Array(x.memory.buffer, p, buf.length).set(buf); return [p, buf.length]; };
  const result = () => Buffer.from(x.memory.buffer, x.result_ptr(), x.result_len()).toString('utf8');
  if (!x.load(...send(fs.readFileSync(bundle)))) throw new Error(`placement generator ${bundle}: ${result()}`);
  const version = result();
  return {
    version: version.replace('+summons', ''), summons: version.endsWith('+summons'),
    respond(req) { if (!x.respond(...send(Buffer.from(JSON.stringify(req))))) throw new Error(`placement generator: ${result()}`); return JSON.parse(result()); },
  };
}
