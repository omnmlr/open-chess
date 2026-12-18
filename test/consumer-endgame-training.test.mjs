import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {playEndgameTrainingTurn as play,ENDGAME_TRAINING_PRESETS} from '../src/consumer-endgame-training.mjs';
import {probeThreePieceEndgame} from '../src/local-three-piece-tablebase.mjs';
import {pushUci} from '../src/rules.mjs';
const reference=s=>probeThreePieceEndgame({fen:s.startFen,moves:s.moves,permitted:true});
const value=m=>m.actualTerminalWdl5AfterMove===null?m.rootPerspectiveWdl5AtZero:-m.actualTerminalWdl5AfterMove;
function continuation(s,move){return play({startFen:s.startFen,moves:s.moves,humanColor:s.humanColor,move,permitted:true});}
function verifyTurn(before,after,move){
  const replay=new Chess(before.startFen);for(const uci of before.moves)pushUci(replay,uci);
  const played=pushUci(replay,move);assert.equal(after.userMove.san,played.san);
  assert.equal(after.positions.at(after.reply?-2:-1).fen,replay.fen());
  if(after.reply){
    const choices=probeThreePieceEndgame({fen:before.startFen,moves:[...before.moves,move],permitted:true});
    const chosen=choices.moves.find(x=>x.uci===after.reply.uci);
    assert.ok(chosen);assert.equal(value(chosen),Math.max(...choices.moves.map(value)));
    assert.equal(pushUci(replay,after.reply.uci).san,after.reply.san);assert.equal(after.engine.name,'Local Syzygy endgame sparring');
  }
  assert.equal(replay.fen(),after.positions.at(-1).fen);
}

test('presets have the claimed tablebase winning or drawing class, inspection hides grading keys',()=>{
  for(const [preset,scenario] of Object.entries(ENDGAME_TRAINING_PRESETS)){
    const s=play({preset,permitted:true});
    assert.equal(s.startFen,scenario.fen);assert.equal(s.humanColor,scenario.humanColor);
    assert.equal(s.endgameReference.wdl5AtZero,preset==='pawn-defense'?0:2);
    assert.equal(s.phase,s.humanColor+'-to-move');assert.equal(s.positions.length,1);
    assert.equal(s.engine,null);assert.deepEqual(s.moves,[]);
    assert.ok(!Object.hasOwn(s.endgameReference,'referencePreservingMoves'));
    assert.ok(!JSON.stringify(s).includes('referencePreservingMoves'));
  }
});

test('actual tablebase opponent returns legal best-class defensive responses, and corrective feedback is exact',()=>{
  let s=play({preset:'pawn-promotion',permitted:true});
  for(const move of ['f6g7','g2g4']){
    const after=continuation(s,move);verifyTurn(s,after,move);
    assert.equal(after.trainingFeedback.beforeClass,'win');
    assert.equal(after.trainingFeedback.afterClass,move==='g2g4'?'win':'draw');
    assert.equal(after.trainingFeedback.preserved,move==='g2g4');
  }
  s=play({preset:'pawn-defense',permitted:true});
  for(const move of ['f2f3','f2e2']){
    const after=continuation(s,move);verifyTurn(s,after,move);
    assert.equal(after.trainingFeedback.beforeClass,'draw');assert.equal(after.trainingFeedback.afterClass,move==='f2f3'?'draw':'loss');
    assert.equal(after.trainingFeedback.preserved,move==='f2f3');
  }
  assert.throws(()=>continuation(s,'f2f4'),{code:'invalid_move'});
});

test('actual queen, rook and pawn conversion can continue to legal checkmate; all opponent branches preserve the best local class',()=>{
  for(const preset of ['queen-mate','rook-mate','pawn-promotion']){
    let s=play({preset,permitted:true});
    const seen=new Set();let promotions=0;
    for(let i=0;i<58&&s.phase.endsWith('-to-move');i++){
      const r=reference(s);assert.equal(r.wdl5AtZero,2);
      const candidates=r.moves.filter(m=>value(m)===2);
      assert.ok(candidates.length);
      // Independent conversion partner: choose terminal mate first, then
      // promoting to queen/zeroing; otherwise minimize child DTZ with a
      // seen-position penalty to avoid voluntary repetition.
      const scored=candidates.map(m=>{
        const b=new Chess(s.positions.at(-1).fen);pushUci(b,m.uci);
        return {m,score:(m.localTerminalAfterMove==='checkmate'?-10000:0)+(m.zeroing?-200:0)+(m.uci.endsWith('q')?-100:0)+
          (seen.has(b.fen().split(' ').slice(0,4).join(' '))?1000:0)+Math.abs(m.dtz50RoundedAfterMove??0)};
      }).sort((a,b)=>a.score-b.score||a.m.uci.localeCompare(b.m.uci));
      const move=scored[0].m.uci; if(move.length===5)promotions++;
      const after=continuation(s,move);verifyTurn(s,after,move);assert.equal(after.trainingFeedback.preserved,true);
      for(const pos of after.positions.slice(-2))seen.add(pos.fen.split(' ').slice(0,4).join(' '));
      s=after;
    }
    assert.equal(s.termination,'checkmate',preset+': '+JSON.stringify(s.moves));assert.equal(s.result,'1-0');
    assert.equal(new Chess(s.positions.at(-1).fen).isCheckmate(),true);
    if(preset==='pawn-promotion')assert.equal(promotions,1);
  }
});

test('automatic draw and underpromotion work without claiming a nonzero-clock proof',()=>{
  let s=play({startFen:'7k/8/8/5K2/2Q5/8/8/8 w - - 149 1',permitted:true});
  assert.equal(s.endgameReference.category,null);
  s=continuation(s,'f5e5');assert.equal(s.termination,'seventy-five-moves');assert.equal(s.result,'1/2-1/2');assert.equal(s.reply,null);
  s=play({startFen:'7k/P7/8/8/8/8/8/6K1 w - - 0 1',permitted:true});
  s=continuation(s,'a7a8n');assert.equal(s.termination,'insufficient-material');assert.equal(s.result,'1/2-1/2');
  assert.equal(s.trainingFeedback.afterClass,'draw');
});

test('rejects extra arguments, unsupported material, malformed and ended histories, without network or engine fallback',()=>{
  assert.throws(()=>play({preset:'queen-mate'}),{code:'not_permitted'});
  assert.throws(()=>play({preset:'wrong',permitted:true}),{code:'invalid_input'});
  assert.throws(()=>play({preset:'queen-mate',startFen:'x',permitted:true}),{code:'invalid_input'});
  assert.throws(()=>play({preset:'queen-mate',enginePath:'/tmp/x',permitted:true}),{code:'invalid_input'});
  assert.throws(()=>play({startFen:Chess.DEFAULT_POSITION??new Chess().fen(),permitted:true}),{code:'unsupported_endgame'});
  assert.throws(()=>play({preset:'queen-mate',moves:['a1a2'],permitted:true}),{code:'invalid_history'});
  assert.throws(()=>play({preset:'pawn-defense',humanColor:'white',move:'f2f3',permitted:true}),{code:'opponent_turn'});
  const terminal=play({startFen:'7k/6Q1/5K2/8/8/8/8/8 b - - 0 1',permitted:true});
  assert.equal(terminal.result,'1-0');assert.throws(()=>continuation(terminal,'h8g8'),{code:'game_ended'});
});
