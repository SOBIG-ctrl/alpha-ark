// install(Match, mates, data): the AI seats of every four-player match on this data play with makeTeammates' hooks. Human seats
// (also on autoplay or after leaving), eliminated seats and matches on other data keep the game's own behaviour.
export function install(Match, mates, data) {
  const P = Match.prototype, old = { botFor: P.botFor, diy: P._diyChoice, round: P._startRoundAfterOffers };
  const on = (m) => m.data === data && !m.isSolo;
  const ours = (m, ps) => on(m) && mates.plays(ps);
  P.botFor = function (ps) { return ours(this, ps) ? mates.strategy : old.botFor.call(this, ps); };
  P._diyChoice = function (ps) { return ours(this, ps) && ps.bandId ? mates.diyChoice(this, ps) : old.diy.call(this, ps); };
  P._startRoundAfterOffers = function (r) { const x = old.round.call(this, r); if (on(this)) mates.snapshot(this); return x; };
  return () => { P.botFor = old.botFor; P._diyChoice = old.diy; P._startRoundAfterOffers = old.round; };
}
