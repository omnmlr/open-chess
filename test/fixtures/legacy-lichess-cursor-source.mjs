// Synthetic provider fixtures; no actual users, games or credentials.
export const SNAPSHOT=Date.UTC(2020,2,1),DAY=86400000;
export const USERS=['fixturepartial','fixturecomplete','fixtureincremental'];
const totals={fixturepartial:112,fixturecomplete:16,fixtureincremental:9};
const offsets={fixturepartial:1000,fixturecomplete:2000,fixtureincremental:3000};
export function sourceGame(user,n,createdAt=SNAPSHOT-15*DAY+n*1000){
  return {id:(offsets[user]+n).toString(36).padStart(8,'0'),createdAt,variant:'standard',status:'resign',speed:'blitz',perf:'blitz',rated:true,
    pgn:`[Event "Synthetic legacy archive control"]\n[White "${user}"]\n[Black "fixture-opponent"]\n[Round "${n}"]\n[Result "1-0"]\n[TimeControl "300+0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0`};
}
export function sourceRows(user,{corrected=false,additional=false}={}){
  const n=totals[user],rows=Array.from({length:n},(_,i)=>sourceGame(user,i+1));
  // The synthetic old index omitted the newest eligible game. A different
  // previously seen game is unavailable in the corrected source, to test
  // retaining old records until a successful full reconciliation.
  const excluded=corrected?n-1:n;
  const result=rows.filter((_,i)=>i+1!==excluded);
  if(corrected&&(user==='fixtureincremental'||additional))result.push(sourceGame(user,n+1,SNAPSHOT+DAY));
  return result;
}
export function selectRows(rows,url){
  const q=new URL(url).searchParams;
  return rows.filter(x=>x.createdAt<Number(q.get('until'))&&(!q.has('since')||x.createdAt>Number(q.get('since'))))
    .sort((a,b)=>b.createdAt-a.createdAt).slice(0,Number(q.get('max')));
}
export const ndjson=rows=>new Response(rows.map(x=>JSON.stringify(x)).join('\n')+'\n',{headers:{'content-type':'application/x-ndjson'}});
