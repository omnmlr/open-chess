/** Single-stage fixed-time or Fischer increment only. Unknown, correspondence,
 * delay, multi-stage and invalid controls are deliberately unclassified. */
export function careerTimeControl(value) {
  if(typeof value!=='string')return null;
  const m=/^(\d{1,5})(?:\+(\d{1,4}))?$/.exec(value);
  if(!m)return null;
  const base=Number(m[1]),increment=Number(m[2]??0);
  return base>=1&&base<=86400&&increment<=600?{base,increment}:null;
}
const WEIGHTS={n:3,b:3,r:5,q:9};
export function careerPhase(ply,fen) {
  const material=[...(fen?.split(' ')[0]??'')].reduce((s,p)=>s+(WEIGHTS[p.toLowerCase()]??0),0);
  if(material<=18)return 'endgame';
  return ply<=20?'opening':'middle';
}
export const careerTroubleSeconds=({base})=>Math.max(10,Math.min(60,base*0.1));
export const CAREER_TROUBLE_RULE='Observed pre-move clock <= max(10s, min(60s, 10% of initial time)); relative heuristic, not a fixed below-60s threshold.';

/** Conservative per-color move clock accounting. PGN `%clk` is time remaining
 * AFTER the corresponding move. Use adjacent observations for the *same player*.
 * First move and gaps are unknown; do not invent consumption from a flag's 0. */
export function careerClockRows(game, turn) {
  const tc=careerTimeControl(game.headers?.TimeControl);
  if(!tc)return [];
  let previous=null, ownMoves=0;
  const rows=[];
  for(const move of game.plies) {
    if(move.turn!==turn)continue;
    ownMoves++;
    const current=move.clockSeconds;
    const physicallyPossible=typeof current==='number'&&Number.isFinite(current)&&current>=0&&current<=tc.base+tc.increment*ownMoves+1;
    const validBefore=previous!==null;
    // Source timestamps may be to the nearest second. Allow 1s rounding, but
    // abstain from larger clock additions/adjustments instead of clamping them.
    const raw=physicallyPossible&&validBefore?previous+tc.increment-current:null;
    const elapsed=raw!==null&&raw>=-1&&raw<=previous+1?Math.max(0,raw):null;
    const adjusted=raw!==null&&elapsed===null;
    rows.push({ply:move.ply,san:move.san,phase:careerPhase(move.ply,move.before),elapsed,
      // A prior observed remaining clock still supports a time-trouble label
      // when the next post-move clock is missing, but not on known adjustments.
      remainingBefore:validBefore&&!adjusted?previous:null,
      inTrouble:validBefore&&!adjusted?previous<=careerTroubleSeconds(tc):null,
      relativeBudget:elapsed===null?null:elapsed/(tc.base+40*tc.increment),
      reason:elapsed===null?(adjusted?'clock-adjustment':!physicallyPossible?'missing-or-impossible-clock':!validBefore?'no-adjacent-same-color-clock':'not-estimable'):null});
    previous=physicallyPossible?current:null;
  }
  return rows;
}

/** Provider time class when present, otherwise explicit local duration buckets.
 * Generic PGN never claims provider affiliation or membership of a rating pool. */
export const CAREER_TIME_CLASSES=Object.freeze(['ultraBullet','bullet','blitz','rapid','classical','correspondence','daily','unclassified']);
export function careerTimeClass(g){
  if(g.source!=='pgn'&&CAREER_TIME_CLASSES.includes(g.timeClass))return {name:g.timeClass,origin:'provider'};
  if(g.source!=='pgn')return {name:'unclassified',origin:'missing-provider-metadata'};
  const tc=careerTimeControl(g.headers?.TimeControl);
  if(!tc)return {name:'unclassified',origin:'missing-or-unsupported-pgn-time-control'};
  const seconds=tc.base+40*tc.increment;
  return {name:seconds<30?'ultraBullet':seconds<180?'bullet':seconds<480?'blitz':seconds<1500?'rapid':'classical',origin:'local-pgn-duration-bucket'};
}
