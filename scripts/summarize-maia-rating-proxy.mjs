// Deterministic MIT research-only summary. No model or provider calls,
// train-only predictors; separate calibration and held-out split.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const [selectedFile,resultFile,output]=process.argv.slice(2);
const raw=readFileSync(selectedFile),s=JSON.parse(raw),r=JSON.parse(readFileSync(resultFile));
const sha=x=>createHash('sha256').update(x).digest('hex'),grid=[1000,1200,1400,1600,1800,2000,2200,2400];
assert.equal(r.selectionSha256,sha(raw));assert.deepEqual(r.grid,grid);
const mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
const quant=(x,q)=>[...x].sort((a,b)=>a-b)[Math.floor(q*(x.length-1))];
const median=x=>{const a=[...x].sort((a,b)=>a-b),i=Math.floor(a.length/2);return a.length%2?a[i]:(a[i-1]+a[i])/2;};
const clip=x=>Math.min(2399,Math.max(1000,x)),keys=new Set();
assert.equal(r.rows.length,s.rows.length);
const rows=s.rows.map((x,i)=>{
 const p=r.rows[i];assert.equal(p.month,x.month);assert.equal(p.ordinal,x.ordinal);assert.ok(!keys.has(x.month+':'+x.ordinal));keys.add(x.month+':'+x.ordinal);
 if(p.error)return {...x,failed:true};
 assert.equal(p.positions.length,8);
 for(let j=0;j<8;j++){const a=p.positions[j],b=x.positions[j];assert.equal(a.ply,b.ply);assert.equal(a.rootSha256,b.rootSha256);assert.equal(a.legalCount,b.legalCount);assert.equal(a.gridLogProb.length,grid.length);assert.ok([...a.gridLogProb,a.fixedLogProb,a.actualLogProb].every(n=>Number.isFinite(n)&&n<=0));}
 const sums=grid.map((_,k)=>p.positions.reduce((a,b)=>a+b.gridLogProb[k],0)),max=Math.max(...sums),weights=sums.map(v=>Math.exp(v-max)),center=weights.reduce((a,v,k)=>a+v*grid[k],0)/weights.reduce((a,b)=>a+b,0);
 return {...x,center,rawArgmax:grid[sums.indexOf(max)],flatness: (max-Math.min(...sums))/8,fixedNll:-mean(p.positions.map(p=>p.fixedLogProb)),actualNll:-mean(p.positions.map(p=>p.actualLogProb))};
});
const fit=rows.filter(x=>x.split==='fit'&&!x.failed),cal=rows.filter(x=>x.split==='calibration'&&!x.failed),test=rows.filter(x=>x.split==='test'&&!x.failed);
assert.ok(fit.length>1&&test.length>0,'Insufficient valid fit/test data');
function ols(key){
 const xs=fit.map(x=>x[key]),ys=fit.map(x=>x.subjectRating),mx=mean(xs),my=mean(ys),den=xs.reduce((a,x)=>a+(x-mx)**2,0),slope=den?xs.reduce((a,x,i)=>a+(x-mx)*(ys[i]-my),0)/den:0;
 return {intercept:my-slope*mx,slope};
}
const models={primary:ols('center'),fixedNll:ols('fixedNll'),opponentFit:ols('opponentRating')};
const predict=(m,x)=>clip(m.intercept+m.slope*x),fitMedian=median(fit.map(x=>x.subjectRating));
const predictions=x=>({primary:predict(models.primary,x.center),fitMedian:clip(fitMedian),fixed1500:1500,fixedNll:predict(models.fixedNll,x.fixedNll),opponentFit:predict(models.opponentFit,x.opponentRating),rawOpponent:clip(x.opponentRating),rawArgmax:clip(x.rawArgmax),rawCenter:clip(x.center)});
const errors=cal.map(x=>Math.abs(x.subjectRating-predictions(x).primary)).sort((a,b)=>a-b),rank=Math.ceil((errors.length+1)*0.9),radius=errors[rank-1]??null;
const tests=test.map(x=>{const pred=predictions(x),interval=radius===null?null:[clip(pred.primary-radius),clip(pred.primary+radius)],width=interval?interval[1]-interval[0]:null;
 return {month:x.month,ordinal:x.ordinal,band:x.band,target:x.subjectRating,actualOpponent:x.opponentRating,predictions:pred,interval,width,covered:interval?x.subjectRating>=interval[0]&&x.subjectRating<=interval[1]:null,abstain:x.flatness<0.05||width===null||width>600,flatness:x.flatness};});
function metrics(rs,key){
 if(!rs.length)return null;const es=rs.map(x=>x.predictions[key]-x.target),ae=es.map(Math.abs);
 return {n:es.length,mae:mean(ae),rmse:Math.sqrt(mean(es.map(x=>x*x))),medianAbsoluteError:median(ae),bias:mean(es)};
}
const methods=Object.keys(tests[0].predictions),testMetrics=Object.fromEntries(methods.map(m=>[m,metrics(tests,m)])),perBand=Array.from({length:4},(_,i)=>({band:i,metrics:Object.fromEntries(methods.map(m=>[m,metrics(tests.filter(x=>x.band===i),m)]))}));
const baselines=['fitMedian','fixed1500','fixedNll','opponentFit','rawOpponent'];let rng=0x6d616961;
const random=n=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return Math.floor(rng/4294967296*n);};
const samples=Object.fromEntries(baselines.map(b=>[b,[]]));
for(let i=0;i<2000;i++){const idx=Array.from({length:tests.length},()=>random(tests.length));for(const b of baselines)samples[b].push(mean(idx.map(j=>Math.abs(tests[j].predictions[b]-tests[j].target)-Math.abs(tests[j].predictions.primary-tests[j].target))));}
const improvements=Object.fromEntries(baselines.map(b=>[b,{delta:testMetrics[b].mae-testMetrics.primary.mae,relative:(testMetrics[b].mae-testMetrics.primary.mae)/testMetrics[b].mae,bootstrap95:[quant(samples[b],.025),quant(samples[b],.975)]}]));
const strongest=[...baselines].sort((a,b)=>testMetrics[a].mae-testMetrics[b].mae)[0];
const covered=tests.filter(x=>x.covered===true).length,retained=tests.filter(x=>!x.abstain),widths=tests.map(x=>x.width).filter(Number.isFinite),widthMedian=widths.length?median(widths):null;
const allQuota=s.selectionCounts.every(x=>x.counts.every(n=>n===x.quotaPerBand)),failed=rows.filter(x=>x.failed).length,gate={
 fullQuotaNoFailure:allQuota&&failed===0,maeAtMost200:testMetrics.primary.mae<=200,improvement:improvements[strongest].delta>=50&&improvements[strongest].relative>=.1&&improvements[strongest].bootstrap95[0]>0,
 intervalCoverage:radius!==null&&covered/tests.length>=.85,intervalWidth:widthMedian!==null&&widthMedian<=500,perBand:perBand.every(x=>x.metrics.primary&&x.metrics.primary.mae<=300),retained:retained.length/tests.length>=.75};
const nllComparison=Object.fromEntries(['fit','calibration','test'].map(a=>{const xs=rows.filter(x=>!x.failed&&x.split===a);return [a,{games:xs.length,actualConditionMeanNll:xs.length?mean(xs.map(x=>x.actualNll)):null,fixed1500MeanNll:xs.length?mean(xs.map(x=>x.fixedNll)):null,actualBetterGames:xs.filter(x=>x.actualNll<x.fixedNll).length}];}));
const out={kind:'maia-rating-proxy-summary-v1',selectionSha256:sha(raw),resultsSha256:sha(readFileSync(resultFile)),counts:{fit:fit.length,calibration:cal.length,test:test.length,failed,selected:s.rows.length},models,fitMedian,testMetrics,perBand,strongestBaseline:strongest,improvements,calibration:{rank,radius,nominalCoverage:.9,actualTestCoverage:radius===null?null:covered/tests.length,medianTestWidth:widthMedian},abstention:{retained:retained.length,total:tests.length,retainedMetrics:metrics(retained,'primary')},nllComparison,gate,gatePassed:Object.values(gate).every(Boolean),testRows:tests,scope:'Post-training recorded pre-game rating proxy research only; no intrinsic rating or product claim.'};
writeFileSync(output,JSON.stringify(out,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({...out,testRows:undefined},null,2));
