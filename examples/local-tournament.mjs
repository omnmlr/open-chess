// Controlled offline acceptance run; these callbacks are test participants, not AI providers.
import {runTournament} from '../src/tournament.mjs';
const position='6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1';
const participants=['fixture-a','fixture-b'].map(id=>({id,assistance:'unassisted',chooseMove:()=> 'a1a8'}));
console.log(JSON.stringify(await runTournament({participants,starts:[position],seed:17,maxPlies:4}),null,2));
