# Assessment recommendation-to-launch qualification

The previous skill profile correctly recommended a comparable calculation
band (authored difficulty 3, four distinct novel families), but following
its generic calculation focus started a difficulty-1 mate-in-one item.
This was reproduced through actual loopback Streamable HTTP MCP with
native Stockfish 19. A completed Fool's Mate opportunity supplied a
verified familiar practice drill: one completion, zero independent
assessment attempts. The example is synthetic legal game evidence.

The corrected profile returns actionable `startArguments` for the exact
authored topic/difficulty, with known-exposure exclusion when the previous
continuation is supplied. The anonymous and saved MCP paths support the
same diagnostic-only selector. If no matching unknown-exposure families
remain, the user receives an actionable error rather than a generic retry
message. Saved accounts additionally exclude retained historical diagnostic
families, even through an explicitly authorized expired reset. This does not
prove outside familiarity or empirical item equating.

Verification on the integrated candidate:

- Real MCP and native Stockfish test: all four exact recommended
  calculation items, no exposed families, no diagnostic grading before
  completion, separate familiar practice, clear exhaustion text.
- Isolated saved-account regression: complete band, expired reset rejects
  known families without changing saved state, second account unaffected.
- Independent fresh catalogue sweep: all 78 advertised band/focus pairs
  and all nine available profile dimension recommendations started the
  exact topic/difficulty with matching available-family counts. Zero
  mismatches. A separate 32-family synthetic profile's text response
  contained all four recommended starts within the response limit (4,989
  characters).
- Controlled correct answers were fixture/oracle answers, not human
  learning or calibrated chess-skill evidence.

To reproduce the actual MCP and account checks:

```sh
OPENCHESS_TEST_STOCKFISH=/path/to/verified/stockfish \
  node --test --test-name-pattern='profile exact comparable band' \
  test/transformation-independent-learning.test.mjs
node --test test/account-learning.test.mjs
```

Reproduce the independent catalogue sweep:

```js
import {createConsumerLearning} from './src/consumer-learning.mjs';
import {buildPlayerSkillProfile} from './src/player-intelligence.mjs';
import {learningBank} from './src/learning-bank.mjs';
import assert from 'node:assert/strict';
const svc=createConsumerLearning({secret:'independent-band-catalogue-coverage-verify-fixture'});
const ev=svc.plan({minutes:15}).evidence;
const profile=buildPlayerSkillProfile({learningEvidence:ev});
const bank=learningBank();
const measured=row=>row.proof?.withinMoves===2?'calculation':row.topic;
let profileCount=0,allPairs=0;
for(const d of profile.dimensions){
 const n=d.nextAssessment;if(n.status!=='available')continue;
 const s=svc.start(n.startArguments),row=bank.all.get(s.exerciseId);
 assert.equal(measured(row),n.topic);assert.equal(row.difficulty,n.difficulty);
 assert.equal(s.progress.total,n.newFamiliesAvailable);profileCount++;
}
for(const b of ev.assessmentAvailability.bands)for(const focus of b.foci){
 const s=svc.start({mode:'diagnostic',focus,assessmentBand:{topic:b.topic,difficulty:b.difficulty}});
 const row=bank.all.get(s.exerciseId);
 assert.equal(measured(row),b.topic);assert.equal(row.difficulty,b.difficulty);
 assert.equal(s.progress.total,b.totalFamilies);allPairs++;
}
console.log({profileRecommendedDimensions:profileCount,allAdvertisedBandFocusPairsChecked:allPairs,mismatches:0});
```

No production account activation, external consumer access or new spending.
