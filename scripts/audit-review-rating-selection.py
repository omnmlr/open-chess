#!/usr/bin/env python3
"""Independent source-header audit. Does NOT share the JavaScript frame parser.
Checks exact bounded source frames, record identity, rating labels, split
chronology and global disjoint normalized players. Prints aggregate counts
only; usernames and source URLs are never written into the artifact.
"""
import hashlib
import json
import sys
import re
from collections import Counter
from pathlib import Path

def digest(s):return hashlib.sha256(s).hexdigest()
raw_dir=Path(sys.argv[1])
artifact=Path(sys.argv[2])
m=json.loads((artifact/"selection.json").read_text())
source_hashes={p["month"]:p["sha"] for p in m["periods"]}
players=set()
games=set()
by=Counter()
for p in m["periods"]:
    month=p["month"]
    compressed=(raw_dir/(month+".partial.zst")).read_bytes()
    if len(compressed)!=1048576 or digest(compressed)!=source_hashes[month]:
        raise ValueError("Wrong bounded source chunk")
    raw=(raw_dir/(month+".raw.pgn")).read_text()
    blocks=re.split(r'(?m)(?=^\[Event ")',raw)
    blocks=[b for b in blocks if b.strip()]
    for s in [x for x in m["selection"] if x["month"]==month]:
        block=blocks[s["sourceFrame"]]
        headers=dict(re.findall(r'(?m)^\[(\w+) "([^"]*)"\]',block))
        if headers["UTCDate"][:7]!=month.replace("-","."):raise ValueError("Unexpected date")
        if headers["WhiteElo"].isdigit() is False or headers["BlackElo"].isdigit() is False:
            raise ValueError("Invalid source rating labels")
        if [int(headers["WhiteElo"]),int(headers["BlackElo"])]!=s["ratings"]:
            raise ValueError("Rating fields differ")
        if headers["Result"] not in {"1-0","0-1","1/2-1/2"}:
            raise ValueError("Noncompleted game")
        if not re.match(r"^Rated "+s["pool"],headers["Event"],re.I):
            raise ValueError("Wrong pool")
        key=digest((m["seed"]+"-game:"+headers["Site"].replace("/game/","/")).encode())
        if key!=s["key"] or key in games:raise ValueError("Wrong or repeated game identity")
        games.add(key)
        for seat in ["White","Black"]:
            name=headers[seat].strip().lower()
            if not name or name in players:raise ValueError("Repeated normalized player in selected data")
            players.add(name)
        by[s["split"]+"/"+s["pool"]]+=1
if len(games)!=len(m["selection"]) or len(players)!=len(games)*2:
    raise ValueError("Incomplete identity audit")
out={"selectionHash":m["selectionHash"],"independentParser":"Python regex on PGN source header block starts, not OpenChess framePgn",
     "games":len(games),"distinctNormalizedPlayers":len(players),"gameOverlap":0,"playerOverlap":0,
     "labelAndMonthMatches":len(games),"splitPoolCounts":dict(by),
     "limitation":"Header identity audit, not proof of stable human identity, fair play, or actual playing strength."}
(artifact/"selection-audit.json").write_text(json.dumps(out,indent=2)+"\n")
print(json.dumps(out,indent=2))
