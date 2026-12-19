"""Deterministic fixture selection from official CC0 2026-05 prefix.
No actual identity selected beyond public game handles; aliases in MCP fixtures.
Cohorts deliberately require one known flag loss: not prevalence representative.
No classifier output consulted during selection."""
import hashlib,json,re,collections,pathlib,zstandard
p=pathlib.Path(__file__).parent; blob=p/'2026-05-prefix.zst'
with blob.open('rb') as f,zstandard.ZstdDecompressor().stream_reader(f) as stream:
    raw=stream.read(28*1024*1024)
# first and last partial frames not admitted
chunks=re.split(r'(?m)(?=^\[Event ")',raw.decode('utf-8','replace'))
records=[]
for chunk in chunks:
    m=re.search(r'(?:^|\s)(1-0|0-1|1/2-1/2)\s*\Z',chunk)
    if not m:continue
    h=dict(re.findall(r'^\[(\w+) "([^"\n]+)"\]$',chunk,re.M));ev=h.get('Event','')
    if h.get('WhiteTitle')=='BOT' or h.get('BlackTitle')=='BOT' or h.get('Variant','Standard')!='Standard':continue
    if h.get('Termination') not in {'Normal','Time forfeit'} or h.get('Result')!=m.group(1):continue
    if '%clk' not in chunk or not re.fullmatch(r'https://lichess.org/[A-Za-z0-9]{8}',h.get('Site','')):continue
    if not re.fullmatch(r'Rated (?:Bullet|Blitz|Rapid|Classical)(?: game| tournament.*)',ev,re.I):continue
    if not re.fullmatch(r'\d+\+\d+',h.get('TimeControl','')):continue
    try: both=[int(h.get('WhiteElo','')),int(h.get('BlackElo',''))]
    except ValueError:continue
    if not all(600<=k<=2600 for k in both):continue
    if chunk.count('%clk')<12 or chunk.count('%clk')>160:continue
    h['pool']=ev.split()[1].lower();records.append((h,chunk,m.group(1)))
people=collections.defaultdict(list)
for i,(h,c,r) in enumerate(records):
    for s in ('White','Black'):
        person=h[s].lower(); lost=r==('0-1' if s=='White' else '1-0')
        people[person].append((i,s,int(h[s+'Elo']),lost and h['Termination']=='Time forfeit'))
def stable(s):return hashlib.sha256(('oc-heldout-coach-v1:'+s).encode()).hexdigest()
cohort_specs=[('PublicHoldoutLow',600,1499,{'bullet','blitz'}),('PublicHoldoutHigh',1700,2600,{'rapid','classical','blitz'})]
out=[];used=set()
for alias,lo,hi,pools in cohort_specs:
    qualified=[]
    for person,items in people.items():
        relevant=[t for t in items if t[0] not in used and records[t[0]][0]['pool'] in pools and lo<=t[2]<=hi]
        if len(relevant)>=4 and any(t[3] for t in relevant):qualified.append((person,relevant))
    if not qualified:
        print(alias,'no eligible recurrent players',len(people)); continue
    person,items=min(qualified,key=lambda v:stable(v[0]))
    # fixed 4-game cap: most recent explicit flag loss + 3 most recent others
    # all within the bounded downloaded chronological prefix.
    ordered=sorted(items,key=lambda t:(records[t[0]][0]['UTCDate'],records[t[0]][0]['UTCTime'],t[0]),reverse=True)
    selected=[next(t for t in ordered if t[3])]
    selected.extend(t for t in ordered if t!=selected[0]);selected=selected[:4]
    selected.sort(key=lambda t:(records[t[0]][0]['UTCDate'],records[t[0]][0]['UTCTime'],t[0]))
    games=[];pgns=[]
    for i,s,elo,flag in selected:
        h,pg,r=records[i];used.add(i)
        date=h['UTCDate'];time=h['UTCTime'];source=h['Site'].split('/')[-1]
        # Remove pre-existing engine evaluations, human annotations and real
        # handles; preserve clocks, moves, date, source time control, ratings,
        # original result and termination. Never fabricate real clock values.
        move_section=pg.strip().split('\n\n',1)[1]
        move_section=re.sub(r'\{([^{}]*)\}',lambda m:' { '+ re.search(r'\[%clk [0-9:.]+\]',m.group(1)).group(0)+' } ' if re.search(r'\[%clk [0-9:.]+\]',m.group(1)) else ' ',move_section)
        gh={k:h[k] for k in ['Date','UTCDate','UTCTime','WhiteElo','BlackElo','TimeControl','Result','ECO','Opening','Termination'] if k in h}
        gh.update(Event='CC0 held-out Lichess standard '+source,Site='https://lichess.org/'+source,White=alias if s=='White' else 'Opponent-'+source,Black=alias if s=='Black' else 'Opponent-'+source,Round=str(len(games)+1))
        # use real exact public game ID in private evidence to allow checking;
        # aliases only for recorded names.
        pgn='\n'.join(f'[{k} "{v.replace(chr(34), chr(39))}"]' for k,v in gh.items())+'\n\n'+move_section.strip()+'\n\n'
        pgns.append(pgn); games.append({'sourceId':source,'date':date,'utcTime':time,'pool':h['pool'],'targetColor':s.lower(),'recordedRating':elo,'explicitFlagLoss':flag,'result':r,'rawSha256':hashlib.sha256(pg.encode()).hexdigest(),'pgnSha256':hashlib.sha256(pgn.encode()).hexdigest()})
    out.append({'alias':alias,'publicPlayerSha256':hashlib.sha256(person.encode()).hexdigest(),'qualifyingPlayers':len(qualified),'eligibleGamesForPlayer':len(items),'games':games})
    (p/(alias+'.pgn')).write_text(''.join(pgns))
metadata={'source':'https://database.lichess.org/standard/lichess_db_standard_rated_2026-05.pgn.zst','license':'CC0-1.0','licenseUrl':'https://database.lichess.org/','contentRange':'bytes 0-4194303/29689176290','compressedSize':blob.stat().st_size,'compressedSha256':hashlib.sha256(blob.read_bytes()).hexdigest(),'decodedSize':len(raw),'decodedSha256':hashlib.sha256(raw).hexdigest(),'completeQualifiedSourceRecords':len(records),'selection':'Deterministic SHA-256 order of players with at least four completed legal-clock candidates in band and one explicit flag loss in this bounded prefix. Per cohort select most recent flag loss plus three most recent distinct remaining records; separate public player hashes; no engine scores or coaching outputs used. Not representative careers. Legal PGN validation follows.','cohorts':out}
(p/'manifest.json').write_text(json.dumps(metadata,indent=2)+'\n')
print(json.dumps({**metadata,'cohorts':[{'alias':x['alias'],'eligibleGames':x['eligibleGamesForPlayer'],'pools':[g['pool'] for g in x['games']],'ratings':[g['recordedRating'] for g in x['games']],'flagLosses':sum(g['explicitFlagLoss'] for g in x['games'])} for x in out]},indent=2))
