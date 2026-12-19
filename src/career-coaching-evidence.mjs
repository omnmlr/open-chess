// A practical bounded score band, not a proof of game outcome, difficulty,
// or an attribution of the cause of a defeat.
const finite=Number.isFinite;
export const FLAG_ESTIMATE_MEANING='Recorded terminal board, mover-relative exact-bound engine estimate: <= -200cp or negative mate is already unfavorable per bounded engine; >= +200cp or positive mate is favorable; other exact cp estimates are competitive. Unknown includes unmeasured/unsupported scores. These thresholds are heuristic; the result label and prior advantage do not establish why the game ended.';
export function terminalFlagBand(cp,mate){
  if(finite(mate)&&mate!==0)return mate<0?'alreadyLosing':'favorable';
  if(!finite(cp))return 'uncertain';
  return cp<=-200?'alreadyLosing':cp>=200?'favorable':'competitive';
}
export function flagSummary(total,{alreadyLosing=0,competitive=0,favorable=0}={}){
  return {total,measured:alreadyLosing+competitive+favorable,alreadyLosing,competitive,favorable,uncertain:Math.max(0,total-alreadyLosing-competitive-favorable),meaning:FLAG_ESTIMATE_MEANING,
    ...(competitive+favorable>=2?{optionalDiagnostic:{title:'Review competitive/favorable flagged endings',measuredGames:competitive+favorable,
      action:'Review one or two recorded terminal boards in the competitive/favorable bands. Ask the learner whether clock allocation, interruption or something else mattered. Check preceding decisions and clock evidence before making any training recommendation.',
      meaning:'This is an optional diagnostic worth exploring, not a diagnosis, a ranked weakness, or proof the game was lost because of clock usage.'}}:{})};
}
// We cannot infer human difficulty or why clock consumption occurred from
// a bounded engine score. Report objective decision outcome separately.
export function practicalDeterioration({bestCp,bestMate,playedCp,playedMate,cpLoss,expectedScoreLoss}={}){
  const a=terminalFlagBand(bestCp,bestMate),b=terminalFlagBand(playedCp,playedMate);
  // A swing through equality can be substantial even if both scores
  // are inside the broad terminal band. Require both measures here.
  if(a==='competitive'&&b==='competitive')return bestCp>0&&playedCp<0&&cpLoss>=100&&expectedScoreLoss>=.20;
  if(a==='uncertain'||b==='uncertain'||!(a==='favorable'&&b!=='favorable'||a==='competitive'&&b==='alreadyLosing'))return false;
  return (finite(cpLoss)&&cpLoss>=100)||(finite(expectedScoreLoss)&&expectedScoreLoss>=.1)||
    (finite(bestMate)&&bestMate>0&&!(finite(playedMate)&&playedMate>0))||(finite(playedMate)&&playedMate<0&&!(finite(bestMate)&&bestMate<0));
}
export function longThinkContext({bestCp,bestMate,playedCp,playedMate,expectedScoreLoss,cpLoss,legalMoves,bestUci,playedUci}={}){
  const pre=terminalFlagBand(bestCp,bestMate),post=terminalFlagBand(playedCp,playedMate);
  const otherSoundChoice=pre===post&&['competitive','favorable'].includes(pre)&&
    bestUci&&playedUci&&bestUci!==playedUci&&finite(cpLoss)&&cpLoss>=0&&cpLoss<=40&&
    finite(expectedScoreLoss)&&expectedScoreLoss>=0&&expectedScoreLoss<=.05;
  const outcome=otherSoundChoice?'comparable-played-alternative':finite(bestMate)&&bestMate>0&&finite(playedMate)&&playedMate>0?'winning-mate-retained':
    pre==='favorable'&&post==='favorable'?'favorable-estimate-retained':
    (pre==='competitive'||pre==='favorable')&&post==='alreadyLosing'?'crossed-to-large-disadvantage':
    bestUci&&playedUci&&bestUci===playedUci?'engine-best-move-matched':
    finite(expectedScoreLoss)&&expectedScoreLoss<.05?'small-bounded-expected-score-loss':
    finite(cpLoss)||finite(expectedScoreLoss)?'bounded-comparison-available':'insufficient-engine-evidence';
  const compatibleSmallLoss=(finite(cpLoss)||finite(expectedScoreLoss))&&!(finite(cpLoss)&&cpLoss>=100)&&!(finite(expectedScoreLoss)&&expectedScoreLoss>=.1)&&!(finite(bestMate)&&bestMate>0&&!(finite(playedMate)&&playedMate>0));
  const demonstratedStrength=legalMoves!==1&&pre!=='uncertain'&&post!=='uncertain'&&(otherSoundChoice||outcome==='winning-mate-retained'||outcome==='favorable-estimate-retained'&&compatibleSmallLoss||outcome==='engine-best-move-matched'&&pre!=='alreadyLosing')?'Measured decision retained favorable or adequate engine evidence; recognize the successful choice without claiming why the time was spent.':null;
  return {outcome,demonstratedStrength,rootBand:pre,playedBand:post,legalMoves:finite(legalMoves)?legalMoves:null,assessment:'insufficient-evidence-to-judge-time-allocation',
    meaning:'Clock usage and bounded move quality are separate. A good move may warrant time; a single legal move or engine gap does not establish human difficulty, and elapsed time alone does not establish waste.'};
}
