// The teammate input of the role nets (engine/src/econ/team.rs, attn.rs): what a seat knows of the three others, as they stood
// at the last snapshot (after the strategy draft, then at every round's start; never during a prep).
import fs from 'node:fs';

export const TM_N = 3, TM_UNITS = 24, TM_UI = 5, TM_F = 64;
/** the strategy one-hot's order (team.rs TM_BANDS) */
export const TM_BANDS = ['band_bonus', 'band_amiya', 'band_takecare', 'band_fund', 'band_weakness', 'band_ioleta', 'band_amedic'];
const F_LP = 52, F_BAND = 56;
/** rounded as the training stored the inputs (attn.mjs h16) */
const h16 = typeof Math.f16round === 'function' ? Math.f16round : (() => {
  const F = new Float32Array(1), U = new Uint32Array(F.buffer);
  return (x) => {             // round to nearest even at f16 precision (normals, subnormals, overflow → ±inf)
    if (!Number.isFinite(x) || x === 0) return x;
    const a = Math.abs(x);
    if (a >= 65520) return x > 0 ? Infinity : -Infinity;
    if (a < 6.103515625e-5) { const q = 5.960464477539063e-8; return Math.sign(x) * Math.round(a / q) * q; }   // subnormal: even rounding via Math.round is half-up; ties are vanishingly rare here
    F[0] = x; const u = U[0], lsb = (u >>> 13) & 1, rest = u & 0x1fff;
    let v = u & ~0x1fff; if (rest > 0x1000 || (rest === 0x1000 && lsb)) v += 0x2000;
    U[0] = v >>> 0; return F[0];
  };
})();

/** one seat as the others see it → { u: [[chess, item, item, item, on board]…], f: Float32Array(TM_F) } */
export function snap(ps, gd, { boardOrder, BONDS, V }) {
  const f = new Float32Array(TM_F), u = [];
  if (ps.alive) {
    const unit = (p, board) => {
      if (!p || p.kind !== 'chess' || u.length >= TM_UNITS) return;
      const r = [V.chessIdx.get(p.id) || 0, 0, 0, 0, board];
      (p.items || []).slice(0, 3).forEach((it, j) => { r[1 + j] = V.itemIdx.get(it.id) || 0; });
      u.push(r);
    };
    for (const { piece } of boardOrder(ps.board)) unit(piece, 1);
    for (const p of ps.hand) unit(p, 0);
  }
  BONDS.forEach((b, i) => {
    const s = gd.bond?.(b) ? ps.bonds?.[b] : null;
    if (!s) return;
    f[2 * i] = Math.min(3, (Number.isFinite(s.layers) ? s.layers : 0) / 100); f[2 * i + 1] = s.active ? 1 : 0;
  });
  f[F_LP] = (Number.isFinite(ps.lp) ? ps.lp : 0) / 40; f[F_LP + 1] = ps.alive ? 1 : 0;
  f[F_LP + 2] = ps.shop.level / 6; f[F_LP + 3] = ps.alive ? ps.deployCount / 10 : 0;
  const b = TM_BANDS.indexOf(ps.bandId); if (b >= 0) f[F_BAND + b] = 1;
  return { u, f };
}

/** the teammate tensors of an exported net (attn.mjs loadAttn leaves them out); null for a net without them */
export function loadTeam(path) {
  const spec = JSON.parse(fs.readFileSync(`${path}.json`, 'utf8'));
  if (!spec.team) return null;
  const { n, units, ui, f } = spec.team;
  if (n !== TM_N || units !== TM_UNITS || ui !== TM_UI || f !== TM_F) throw new Error(`${path}: its teammate input is not the one written here`);
  const buf = fs.readFileSync(path), all = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)), T = {};
  let off = 0;
  for (const [name, shape] of spec.tensors) { const len = Math.max(1, shape.reduce((a, b) => a * b, 1)); if (name.startsWith('tm_')) T[name] = all.subarray(off, off + len); off += len; }
  return T;
}

/** tm_proj(Σ_j mean_units(E[chess] + Σ E[items] + on board · tm_board) + tm_lin(f_j)) over the other seats' snapshots, in seat order after this one */
function teamVec(net, T, others) {
  const { d, emb, chessOff, itemOff } = net, sum = new Float32Array(d), out = new Float32Array(d);
  for (let j = 0; j < TM_N; j++) {
    const s = others[j], u = new Float32Array(d), n = Math.max(1, (s?.u || []).filter((r) => r[0]).length);
    const add = (row) => { for (let k = 0; k < d; k++) u[k] += emb[row * d + k]; };
    for (const r of s?.u || []) {
      if (!r[0]) continue;
      add(chessOff + r[0]);
      for (let k = 1; k < 4; k++) if (r[k]) add(itemOff + r[k]);
      if (r[4]) for (let k = 0; k < d; k++) u[k] += T.tm_board[k];
    }
    for (let k = 0; k < d; k++) {
      let x = T['tm_lin.bias'][k];
      if (s) for (let i = 0; i < TM_F; i++) x += T['tm_lin.weight'][k * TM_F + i] * h16(s.f[i]);
      sum[k] += u[k] / n + x;
    }
  }
  for (let k = 0; k < d; k++) { let x = T['tm_proj.bias'][k]; for (let i = 0; i < d; i++) x += T['tm_proj.weight'][k * d + i] * sum[i]; out[k] = x; }
  return out;
}

/** the net with this decision's teammates: the vector goes on the global token, the only one of type 0, so on that type's row */
export function withTeam(net, T, others) {
  if (!T || !others) return net;
  const v = teamVec(net, T, others), temb = net.temb.slice();
  for (let k = 0; k < net.d; k++) temb[k] += v[k];
  return { ...net, temb };
}
