import json, os, pathlib, subprocess, re, hashlib
D=pathlib.Path(__file__).resolve().parent
rows=[json.loads(x) for x in (D/'receipt.jsonl').read_text().splitlines()]
accepted=[r for r in rows if r['event']=='agent']
injected=[r for r in rows if r['event'].startswith('injected-')]
assert all(r['exit']==1 and r['before']==r['after'] for r in injected)
assert all(r['exit']==0 and r['after']['sequence']==r['before']['sequence']+1 for r in accepted)
assert all(r['after']['sequence']==i+1 and not r['after']['legalMovesDisclosed'] and r['after']['assistance']=='unassisted' for i,r in enumerate(accepted))
assert all(accepted[i]['after']==accepted[i+1]['before'] for i in range(len(accepted)-1))
# Post-run only. Native Stockfish's independent board implementation replays each
# accepted UCI prefix; no search or evaluation command. Output never sent to players.
engine=pathlib.Path(os.environ['OPENCHESS_QA_STOCKFISH'])
commands=[]
moves=[]
for r in accepted:
  moves.append(r['move'])
  commands+=['position startpos moves '+' '.join(moves),'d']
cmd=subprocess.run([str(engine)],cwd=engine.parent,input='\n'.join(commands+['quit','']),capture_output=True,text=True,timeout=60,check=True)
observed=re.findall(r'^Fen: (.+)$',cmd.stdout,re.M)
assert len(observed)==len(accepted),(len(observed),len(accepted))
checks=[]
for i,(actual,row) in enumerate(zip(observed,accepted)):
   expected=row['after']['fen']
   checks.append({'sequence':i+1,'expected':expected,'stockfish':actual,'match':actual==expected})
report={'acceptedPlies':len(accepted),'injectedRejections':len(injected),'allInjectedStateUnchanged':True,'allAcceptedIncrementSequence':True,'allAcceptedContinuity':True,'nativeReplayExactFens':sum(x['match'] for x in checks),'nativeReplayTotal':len(checks),'nativeReplayMismatches':[x for x in checks if not x['match']],'engineBanner':cmd.stdout.splitlines()[0],'engineBinarySha256':hashlib.sha256(engine.read_bytes()).hexdigest(),'status':rows[-1].get('view',accepted[-1]['after'])['status'],'finalResult':rows[-1].get('view',accepted[-1]['after'])['result']}
(D/'replay-verification.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report,indent=2))
