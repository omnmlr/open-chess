/** Compare complete result objects against the exact d5dc482 module path.
 * All rows are synthetic, in memory, and no fetches occur. */
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import * as candidate from '../src/career-archive-opponents.mjs';
if(process.argv.length!==3)throw Error('Pass the pinned predecessor module path.');
const prior=await import(pathToFileURL(resolve(process.argv[2])).href);
const names=['Éloïse99','Eloise99','Áble100','A\u0301ble100','Dhaniel100','Dheniel1000','Älex','Alex','Æon2','æon3','李象12','Ἀθήνα','Åke','Ake','n0rman10','NorthEast','teh80','the80','Knight-Host','knight_host','ßchach','Schach','Zoë','Zoe','Karpov Jr.','Queen’s Pawn','名前15','قائد10','thirtysixlettergrouponestringttttttt','thirtysixlettergrouponestringttttttx'];
function build(module){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE career_archive_games(job TEXT,gkey TEXT,source TEXT,source_id TEXT,played_at INTEGER,time_class TEXT,
 rated INTEGER,color TEXT,outcome TEXT,opening_name TEXT,rating INTEGER,opponent_rating INTEGER,pgn TEXT,PRIMARY KEY(job,gkey));
 CREATE INDEX career_archive_date ON career_archive_games(job,played_at DESC,gkey);
 CREATE INDEX career_archive_filter ON career_archive_games(job,time_class,color,played_at);`);
 module.initArchiveOpponents(db);
 const ins=db.prepare('INSERT INTO career_archive_games VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
 let seed=0xfcc33810;
 db.exec('BEGIN');
 for(let i=0;i<20000;i++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const n=i%8020,name=n<names.length?names[n]:(seed>>>28)%5===0?names[n%names.length]:
   (i%3===0?'zz-fixture-':'dhaniel-')+String(n).padStart(5,'0');
  const o=module.archiveOpponentIdentity(name),source=['pgn','lichess','chess.com'][(seed>>>8)%3],color=seed%7===0?'black':'white';
  const pgn=color==='white'?'[White "owner"]\n[Black "'+name+'"]':'[White "'+name+'"]\n[Black "owner"]';
  ins.run(i%97===0?'other':'fixture',String(i).padStart(6,'0'),source,null,i%137===0?null:i%5===0?-21000000:
   Date.UTC(2022,1,1)+((seed>>>14)%203)*1000,seed%3===0?'rapid':'blitz',seed%4===0?0:1,color,
   ['win','draw','loss'][(seed>>>10)%3],null,1200,1200,pgn,i<1150?null:o.display,i<1150?null:o.key);
 }
 db.exec('COMMIT');return db;
}
const a=build(prior),b=build(candidate);
let compared=0;
const compare=(op,args)=>{
 const expected=prior[op](a,'fixture',args),actual=candidate[op](b,'fixture',args);
 assert.deepEqual(actual,expected,JSON.stringify({op,args}));
 compared++;
 return expected;
};
try{
 const op='discoverArchiveOpponents';
 for(let i=0;i<3;i++)compare(op,{query:'Dhaniel100',limit:17});
 const scopes=[{}, {source:'chess.com'},{timeClasses:['rapid'],rated:true},{source:'pgn',color:'white'}];
 for(const query of [undefined,'Dhaniel100','Dhaniel','dhaneil-01450','Dhaneil-00903','dheniel100','Éloïse99','áble100','Æon','THÉ80',
  'N0rman10','kaRPov jr.','li象','Ἀθήνα','Ａlex','ته80','شطرنج','名前15','zz-fixture-','dhaniel-','zz-fixtuer-8060',
  'thirtysixlettergrouponestringttttttt','thirtysixlettergrouponestringttttttx']){
  for(const [i,offset] of [0,25,5975,6000].entries())compare(op,{query,limit:25,offset,filters:scopes[i]});
 }
 for(const query of ['dhaniel-','zz-fixture-','dhanile-00090'])for(const offset of [5975,6000])compare(op,{query,limit:25,offset});
 for(const opponent of ['dhaniel100','Éloïse99','李象12','teh80','zz-fixture-08007']){
  for(const source of [undefined,'lichess','chess.com','pgn']){
   const filters=source?{source}:{},args={opponent,limit:2,filters};
   const page=compare('archiveOpponentGames',args);
   if(page.nextCursor)compare('archiveOpponentGames',{...args,cursor:page.nextCursor});
  }
 }
 console.log(JSON.stringify({scenario:'fixed-seed synthetic full-response equivalence',gamesPerFixture:20000,compared,exact:true}));
}finally{a.close();b.close();}
