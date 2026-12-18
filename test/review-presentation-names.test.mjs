import test from 'node:test';
import assert from 'node:assert/strict';
import {presentationFromPgnHeaders,normalizeReviewPresentation,attachReviewPresentation} from '../src/review-presentation.mjs';
import {getTeachingGame} from '../src/teaching-games.mjs';
import {parsePgn} from '../src/history.mjs';
import {createVisualEvidence} from '../src/consumer-visual-evidence.mjs';

test('actual Opera Game retains its consultation-player identity only in explicit requested graphics',()=>{
 const teaching=getTeachingGame({id:'opera-1858'}),{games,rejected}=parsePgn(teaching.pgn);
 assert.equal(rejected.length,0);assert.equal(games.length,1);
 const p=presentationFromPgnHeaders(games[0].headers,games[0].result);
 assert.equal(p.white.name,'Paul Morphy');
 assert.equal(p.black.name,teaching.game.black);
 assert.equal(p.black.name,'Duke of Brunswick and Count Isouard (consultation)');
 assert.equal(p.public,false);
 const q={accuracyRms:91,eligibleScoredPlies:6,accuracyCoverage:{potentiallyEligibleChoices:7},sampleBased:true,categories:{best:5,blunder:1},notAnalyzedPlies:0};
 // Synthetic projection-only numbers, never represented as the historical
 // game's engine result. The native browser acceptance separately measures it.
 const review=attachReviewPresentation({kind:'premium-game-review-page',result:'1-0',reviewCoverage:{totalPlies:33,reviewedPlies:33,complete:true},quality:{sides:{white:q,black:q}}},p);
 assert.doesNotMatch(JSON.stringify(review),/Duke of Brunswick|Paul Morphy/);
 const service=createVisualEvidence(),issued=service.issue(review),match=issued.visualOptions.find(x=>x.type==='move-quality'),share=issued.visualOptions.find(x=>x.title==='Black game performance');
 assert.doesNotMatch(JSON.stringify(issued),/Duke of Brunswick|Paul Morphy/);
 const show=(option,more={})=>service.show({receipt:issued.visualReceipt,index:option.index,...more}).visual.data;
 assert.equal(show(match).match.black.name,p.black.name);
 assert.equal(show(match,{showName:false}).match.black.name,undefined);
 assert.equal(show(share).player.name,undefined);
 assert.equal(show(share,{showName:true}).player.name,p.black.name);
});
test('supplied PGN parentheses do not weaken private display-label bounds or public provider username validation',()=>{
 for(const bad of ['<script>alert(1)</script>','a\\b','name/alias',' name ','name\n(other)','name\u200e(other)','name\u2028(other)','a'.repeat(65),'?']){
  assert.equal(presentationFromPgnHeaders({Black:bad},'1-0').black.name,undefined,JSON.stringify(bad));
 }
 const raw={source:'public-provider',public:true,platform:'lichess',sourceId:'EwHRkfas',result:'1-0',white:{name:'Public_Name-1'},black:{name:'other(player)'}};
 const p=normalizeReviewPresentation(raw,'1-0');
 assert.equal(p.white.name,'Public_Name-1');
 assert.equal(p.black.name,undefined);
 assert.equal(presentationFromPgnHeaders({Black:'Name (consultation)'},'1-0').black.name,'Name (consultation)');
});
