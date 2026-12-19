import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeCareerPgns,normalizeCareerEntries} from '../src/career-history.mjs';
import {buildCareerReport} from '../src/career.mjs';
import {assessmentEstimate,buildPlayerSkillProfile,compareCareerGames,compareCareerReports,evaluateAssessmentCalibration,validateCareerCohort} from '../src/player-intelligence.mjs';
import {createConsumerLearning} from '../src/consumer-learning.mjs';
const fixture=()=>normalizeCareerPgns(readFileSync(new URL('./fixtures/overnight-review/controlled-career.pgn',import.meta.url),'utf8')).games;
const who='ReviewStudent';
const dimension=(profile,id)=>profile.dimensions.find(x=>x.id===id);
const metric=(comparison,id)=>comparison.metrics.find(x=>x.id===id);
const row=(i,correct,topic='tactics',difficulty=2,fields={})=>({itemId:'item'+i,family:'family'+i,topic,difficulty,correct,occurredAt:Date.UTC(2020,0,i+1),...fields});
test('generalized cohorts preserve exactly the controlled rapid and blitz ledger and phase distinctions',()=>{
 const games=fixture();
 const c=compareCareerGames({games,player:who,left:{label:'Rapid',timeClasses:['rapid']},right:{label:'Blitz',timeClasses:['blitz']},phase:'opening'});
 assert.equal(c.kind,'career-comparison');assert.equal(c.left.games,6);assert.equal(c.right.games,6);assert.equal(c.overlappingGames,0);
 assert.equal(metric(c,'score').left,75);assert.equal(metric(c,'score').right,25);assert.equal(metric(c,'score').delta,50);
 assert.equal(metric(c,'move-time').left,12.5);assert.equal(metric(c,'move-time').right,89);assert.equal(metric(c,'move-time').leftN,12);
 assert.equal(metric(c,'time-trouble'),undefined);assert.equal(metric(c,'engine-loss'),undefined);
 const none=compareCareerGames({games,player:who,left:{color:'white',timeClasses:['blitz']},right:{opening:'C55',color:'white'}});
 assert.equal(none.left.games,3);assert.equal(none.right.games,6);assert.equal(none.overlappingGames,3);
 const empty=compareCareerGames({games,player:who,left:{opening:'ZZZ'},right:{color:'black'}});
 assert.equal(empty.left.games,0);assert.equal(metric(empty,'score').left,null);assert.equal(metric(empty,'score').delta,null);
});
test('period, exact name/ECO, rating, pool and color filters compose without guesses',()=>{
 const games=fixture();
 const c=compareCareerGames({games,player:who,left:{from:Date.UTC(2026,0,1),through:Date.UTC(2026,0,1,23,59),opening:'Italian Game: Two Knights Defense'},right:{opponentRatingMin:1,opponentRatingMax:10000,color:'black',source:'pgn',rated:null}});
 assert.equal(c.left.games,2);assert.equal(c.right.games,6);
 const filtered=compareCareerGames({games,player:who,left:{opponentRatingMin:9999},right:{relativeRatingMin:-9999,relativeRatingMax:9999}});
 assert.equal(filtered.left.games,0);assert.equal(filtered.right.games,12);
 for(const f of [{foo:true},{from:2,through:1},{rated:'yes'},{color:'red'},{timeClasses:['rapid','rapid']},{opponentRatingMin:2000,opponentRatingMax:1000},{relativeRatingMin:-10000}])assert.throws(()=>validateCareerCohort(f));
 assert.throws(()=>compareCareerGames({games,player:who,phase:'blitz'}),/Phase/);
});
test('full-archive comparisons accept preaggregated internal results and do not fabricate overlap or unavailable engine evidence',()=>{
 const g=buildCareerReport({games:fixture(),player:who});
 const c=compareCareerReports({leftReport:g,rightReport:g,leftLabel:'All earlier',rightLabel:'All later',phase:'endgame'});
 assert.equal(c.left.games,12);assert.equal(c.overlappingGames,null);assert.equal(metric(c,'move-time'),undefined);
 assert.throws(()=>compareCareerReports({leftReport:{games:20},rightReport:g}));
});
test('skill profile is blank without independent selected diagnostics; small samples are shrunk and uncertainty is explicit',()=>{
 const empty=buildPlayerSkillProfile();
 assert.equal(empty.dimensions.length,15);
 assert.ok(empty.dimensions.every(x=>x.status==='insufficient-evidence'&&x.assessment.estimatePct===null&&x.gameObservations.length===0));
 assert.equal(assessmentEstimate(1,1).estimatePct,null);
 assert.equal(assessmentEstimate(3,3).estimatePct,87.5);
 assert.equal(assessmentEstimate(0,3).estimatePct,12.5);
 assert.ok(assessmentEstimate(50,100).interval95[1]-assessmentEstimate(50,100).interval95[0]<assessmentEstimate(1,2).interval95[1]-assessmentEstimate(1,2).interval95[0]);
 assert.throws(()=>assessmentEstimate(5,4),RangeError);
});
test('service diagnostic families deduplicate and do not mix in practice or archived observations',()=>{
 const rows=[row(1,true),row(2,false),row(3,true),row(4,true,'tactics',2,{family:'family2'}),row(5,true,'endgame',3)];
 const profile=buildPlayerSkillProfile({learningEvidence:{assessmentRecords:rows,practiceFirstCorrect:100,practiceFirstAttempts:100,topics:[{topic:'tactics',assessmentFirstAttempts:90,assessmentFirstCorrect:90}],archivedEvidence:[]}});
 const t=dimension(profile,'tactical-awareness').assessment,e=dimension(profile,'endgame-technique').assessment;
 assert.equal(t.attempts,3);assert.equal(t.correct,2);assert.equal(t.estimatePct,62.5);assert.equal(t.byDifficulty[0].difficulty,2);
 assert.equal(e.attempts,1);assert.equal(e.estimatePct,null);assert.equal(profile.coverage.duplicateOrRelatedRecordsExcluded,1);
 assert.equal(dimension(profile,'calculation').assessment.attempts,0);
 assert.throws(()=>buildPlayerSkillProfile({learningEvidence:{assessmentRecords:[row(1,true),row(1,false)]}}),/Conflicting/);
});
test('legacy service counts and genuine career observations are separate, not fabricated ability',()=>{
 const careerReport=buildCareerReport({games:fixture(),player:who});
 const profile=buildPlayerSkillProfile({careerReport,learningEvidence:{topics:[{topic:'tactics',assessmentFirstAttempts:3,assessmentFirstCorrect:3}]}});
 const t=dimension(profile,'tactical-awareness').assessment;
 assert.equal(t.observedSuccessPct,100);assert.equal(t.estimatePct,null);
 assert.equal(dimension(profile,'time-management').gameObservations.find(x=>x.label==='Games reaching recorded time trouble').value,50);
 assert.equal(dimension(profile,'time-management').assessment.attempts,0);
 assert.equal(profile.coverage.careerGames,12);assert.equal(profile.coverage.engineMoves,0);
 assert.ok(!profile.recurringMistakes.some(x=>x.id==='flagged-losses'));assert.equal(dimension(profile,'time-management').gameObservations.find(x=>x.label==='Explicit time-forfeit losses').value,1);
 assert.equal(profile.patterns.find(x=>x.id==='forcing-moves').value,0);
 assert.equal(careerReport.overall.styleMeasurements.playerMoves,36);assert.deepEqual(careerReport.overall.styleMeasurements,careerReport.wrapped.styleMeasurements);
});
test('real learning workflow produces service-graded diagnostic counts; no caller-supplied scores or active diagnostic answers',()=>{
 let time=Date.UTC(2026,0,1);const service=createConsumerLearning({secret:'a'.repeat(48),now:()=>time});
 let s=service.start({mode:'diagnostic'});
 assert.equal(buildPlayerSkillProfile({learningEvidence:s.evidence}).coverage.assessmentAttempts,0);
 // Actual legal move and choice grading, independently stipulated standard diagnostic answers.
 const inputs=['1','d3c4','b2b4','d2d3','c2e4','h1h5','c1c4','b1c2','d1e1','e8g8','h2h1r','d4e3','1','2','a2a1'];
 for(const answer of inputs){
  time+=1000;
  s=service.act({session:s.session,action:s.interaction.type==='choice'?'answer':'move',...(s.interaction.type==='choice'?{answer}:{move:answer})});
  assert.equal(s.evidence.withheld,true);
  assert.equal(buildPlayerSkillProfile({learningEvidence:s.evidence}).coverage.assessmentAttempts,0);
  s=service.act({session:s.session,action:'next'});
 }
 const profile=buildPlayerSkillProfile({learningEvidence:s.evidence});
 assert.equal(profile.coverage.assessmentAttempts,15);assert.equal(dimension(profile,'foundations').assessment.correct,11);
});
test('calibration predictions use only earlier distinct families of the same topic/difficulty',()=>{
 const records=[row(1,true),row(2,true),row(3,true),row(4,false),row(5,true,'endgame'),row(6,false,'tactics',1)];
 const out=evaluateAssessmentCalibration({assessmentRecords:records});
 assert.equal(out.heldOutAttempts,1);assert.equal(out.posteriorBrier,0.765625);assert.equal(out.rawRateBrier,1);assert.equal(out.constantHalfBrier,.25);
 const tied=records.map(x=>({...x,occurredAt:1}));assert.equal(evaluateAssessmentCalibration({assessmentRecords:tied}).heldOutAttempts,0);
 const prog=buildPlayerSkillProfile({learningEvidence:{assessmentRecords:Array.from({length:20},(_,i)=>row(i,i>=10))}}).progress.diagnostic[0];
 assert.equal(prog.earlier.correct,0);assert.equal(prog.recent.correct,10);assert.equal(prog.interpretation,'higher-observed-success');
});


test('same rated provider pool reports pregame opponent-relative score baseline, not across different pools',()=>{
 const raw=readFileSync(new URL('./fixtures/overnight-review/controlled-career.pgn',import.meta.url),'utf8').trim().split(/\n\n(?=\[Event )/);
 // In this very small synthetic fixture all games have supplied legal PGN
 // metadata; provider labels below are fixture labels, not actual attribution.
 const {games}=normalizeCareerEntries(raw.map((pgn,i)=>({pgn,source:'lichess',sourceId:'fixture'+i,rated:true,timeClass:pgn.includes('600+0')?'rapid':'blitz'})));
 const c=compareCareerGames({games,player:who,left:{timeClasses:['rapid'],color:'white'},right:{timeClasses:['rapid'],color:'black'}});
 assert.equal(metric(c,'rating-baseline').leftN,3);assert.equal(metric(c,'rating-baseline').rightN,3);
 assert.ok(c.left.pools[0].ratingBaseline.expectedScorePercentage>=0);
 const mixed=compareCareerGames({games,player:who,left:{timeClasses:['rapid']},right:{timeClasses:['blitz']}});
 assert.equal(metric(mixed,'rating-baseline'),undefined);
 assert.equal(buildCareerReport({games:fixture(),player:who}).pools[0].ratingBaseline,null);
});


test('practice priority is based on conservative observed miss evidence rather than sample volume',()=>{
 const rows=[...Array.from({length:15},(_,i)=>row(i,i>=4,'tactics')),...Array.from({length:4},(_,i)=>row(i+20,i===3,'defense'))];
 const profile=buildPlayerSkillProfile({learningEvidence:{assessmentRecords:rows}});
 assert.equal(profile.recommendations[0].focus,'defense');
 assert.equal(profile.recommendations[1].focus,'tactics');
 const careerReport=buildCareerReport({games:fixture(),player:who});
 const fromGames=buildPlayerSkillProfile({careerReport});
 assert.ok(!fromGames.recommendations.some(x=>x.focus==='time-pressure'&&x.title==='Clock discipline'));
 assert.ok(!fromGames.recommendations.some(x=>x.title==='Collect a matched sample'));
});


test('mixed diagnostic topics/difficulties retain observed counts without pooled forecasts or intervals',()=>{
 const rows=[...Array.from({length:5},(_,i)=>row(i,true,'tactics',1)),
   ...Array.from({length:4},(_,i)=>row(i+10,false,'tactics',3)),
   ...Array.from({length:3},(_,i)=>row(i+20,true,'fork',1,{afterRelatedPractice:true})),
   ...Array.from({length:3},(_,i)=>row(i+24,false,'pin',null))];
 const p=buildPlayerSkillProfile({learningEvidence:{assessmentRecords:rows}}),a=dimension(p,'tactical-awareness').assessment;
 assert.equal(a.attempts,15);assert.equal(a.correct,8);assert.equal(a.observedSuccessPct,53.3);
 assert.equal(a.predictionStatus,'mixed-strata');assert.equal(a.estimatePct,null);assert.equal(a.interval95,null);
 assert.equal(a.byDifficulty.find(x=>x.difficulty===1).estimatePct,null);
 const easy=a.byStratum.find(x=>x.topic==='tactics'&&x.difficulty===1),hard=a.byStratum.find(x=>x.topic==='tactics'&&x.difficulty===3);
 assert.equal(easy.estimatePct,91.7);assert.equal(hard.estimatePct,10);
 const practice=a.byStratum.find(x=>x.topic==='fork');assert.equal(practice.relatedPracticeObservations.afterRecordedRelatedPractice.attempts,3);
 assert.equal(a.byStratum.find(x=>x.topic==='pin').estimatePct,null);
 assert.equal(a.byStratum.find(x=>x.topic==='pin').interval95,null);
 assert.equal(p.recommendations[0].observedBand.topic,'tactics');assert.equal(p.recommendations[0].observedBand.difficulty,3);
 const calibration=evaluateAssessmentCalibration({assessmentRecords:rows});
 assert.equal(calibration.totalDistinctFirstAttempts,15);assert.equal(calibration.unknownDifficultyExcluded,3);
 assert.equal(calibration.heldOutAttempts,3);assert.equal(calibration.insufficientComparablePrior,9);
 assert.ok(calibration.pooledDimensionBrier!==null);
});

test('next assessment uses trusted finite band availability and conservatively subtracts older merged first families',()=>{
 const avail={noveltyStatus:'not-known-exposed',bands:[
   {topic:'opening',difficulty:2,totalFamilies:4,currentRecordedFamilies:1,unseenFamilies:3,foci:['opening','comprehensive']},
   {topic:'opening',difficulty:1,totalFamilies:1,currentRecordedFamilies:0,unseenFamilies:1,foci:['opening','comprehensive']}
 ]};
 const first=row(1,true,'opening',2);
 const profile=buildPlayerSkillProfile({learningEvidence:{assessmentRecords:[first],assessmentAvailability:avail}});
 const next=dimension(profile,'opening-knowledge').nextAssessment;
 assert.equal(next.status,'available');assert.equal(next.topic,'opening');assert.equal(next.difficulty,2);
 assert.equal(next.newFamiliesAvailable,3);assert.equal(next.recordedAttemptsInBand,1);assert.equal(next.focus,'opening');
 assert.ok(profile.assessmentPlan.some(a=>a.dimension==='opening-knowledge'));
 // Account-level merge across resets includes old independent family receipts
 // that the current continuation itself might describe as not exposed.
 const merged=buildPlayerSkillProfile({learningEvidence:{assessmentRecords:[first,row(2,true,'opening',2),row(3,false,'opening',2),row(4,true,'opening',2)],assessmentAvailability:avail}});
 assert.equal(dimension(merged,'opening-knowledge').nextAssessment.difficulty,1);
 const exhausted=buildPlayerSkillProfile({learningEvidence:{assessmentRecords:[first,row(2,true,'opening',2),row(3,false,'opening',2),row(4,true,'opening',2),row(5,true,'opening',1)],assessmentAvailability:avail}});
 assert.equal(dimension(exhausted,'opening-knowledge').nextAssessment.status,'no-unencountered-family');
 assert.equal(dimension(exhausted,'strategic-planning').nextAssessment.status,'no-direct-catalogue-band');
});

test('comparable-count reachability is independent of partial-band priority, including fresh or already measured bands',()=>{
 const band=(topic,difficulty,totalFamilies,currentRecordedFamilies,unseenFamilies,foci)=>({topic,difficulty,totalFamilies,currentRecordedFamilies,unseenFamilies,foci});
 const availability={noveltyStatus:'not-known-exposed',bands:[
   band('positional',2,5,0,5,['positional']),
   band('opening',2,3,1,2,['opening']),
   band('tactics',2,2,0,2,['tactics']),
   band('endgame',3,5,3,2,['endgame'])
 ]};
 const records=[row(1,true,'opening',2),row(2,true,'endgame',3),row(3,false,'endgame',3),row(4,true,'endgame',3)];
 const profile=buildPlayerSkillProfile({learningEvidence:{assessmentRecords:records,assessmentAvailability:availability}});
 const fresh=dimension(profile,'positional-understanding').nextAssessment;
 assert.equal(fresh.recordedAttemptsInBand,0);assert.equal(fresh.newFamiliesAvailable,5);
 assert.equal(fresh.canReachMinimumComparableCount,true);assert.equal(fresh.completingComparableSample,false);
 assert.match(fresh.reason,/Begin a comparable band/);
 const partial=dimension(profile,'opening-knowledge').nextAssessment;
 assert.equal(partial.recordedAttemptsInBand,1);assert.equal(partial.newFamiliesAvailable,2);
 assert.equal(partial.canReachMinimumComparableCount,true);assert.equal(partial.completingComparableSample,true);
 assert.equal(profile.assessmentPlan[0].dimension,'opening-knowledge');
 const sparse=dimension(profile,'tactical-awareness').nextAssessment;
 assert.equal(sparse.canReachMinimumComparableCount,false);assert.equal(sparse.completingComparableSample,false);assert.match(sparse.reason,/cannot yet reach/);
 const measured=dimension(profile,'endgame-technique').nextAssessment;
 assert.equal(measured.status,'available');assert.equal(measured.recordedAttemptsInBand,3);
 assert.equal(measured.canReachMinimumComparableCount,true);assert.equal(measured.completingComparableSample,false);
 assert.match(measured.reason,/already measured comparable band/);
});
test('actual fresh catalogue availability reports reachability consistent with the selected independent-family band',()=>{
 const service=createConsumerLearning({secret:'a'.repeat(48)}),p=service.plan({focus:'positional',minutes:10});
 const profile=buildPlayerSkillProfile({learningEvidence:p.evidence});
 const positional=dimension(profile,'positional-understanding').nextAssessment;
 assert.equal(positional.status,'available');assert.equal(positional.recordedAttemptsInBand,0);assert.ok(positional.newFamiliesAvailable>=3);
 assert.equal(positional.canReachMinimumComparableCount,true);assert.equal(positional.completingComparableSample,false);
 for(const d of profile.dimensions.filter(x=>x.nextAssessment.status==='available')){
  const a=d.nextAssessment;
  assert.equal(a.canReachMinimumComparableCount,a.recordedAttemptsInBand+a.newFamiliesAvailable>=3);
 }
});

test('archive profile recommendations reference their corresponding investigation pattern IDs',()=>{
 const careerReport={...buildCareerReport({games:fixture(),player:who}),archiveCoverage:{complete:true}};
 careerReport.overall.engine={games:4,gamesWithPracticalLoss:2,mateInOne:{missed:2,games:3},tacticalExamples:[]};
 careerReport.coachingScope={requestedFilters:{timeClasses:['blitz'],from:Date.UTC(2026,10,1)}};
 const profile=buildPlayerSkillProfile({careerReport});
 const links=Object.fromEntries(profile.recommendations.filter(x=>x.followUp).map(x=>[x.title,x.followUp]));
 assert.deepEqual(links['Repeated measured deterioration'].suggestedArguments.filters,careerReport.coachingScope.requestedFilters);
 assert.equal(links['Repeated measured deterioration'].lookForPatternId,'measured-decisions');
 assert.equal(links['Missed immediate checkmates'].lookForPatternId,'immediate-mates');
 assert.ok(Object.values(links).every(x=>x.tool==='investigate_full_chess_history'&&x.suggestedArguments.focus==='mistakes'));
});
