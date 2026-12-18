#!/usr/bin/env python3
"""Independent audit of broad source ranges and labels, without candidate JSONL.

Research-only pyarrow. Reads exact cached HTTP range bytes to reconstruct
selected original Parquet rows, independently checks source identity, dates,
pool, labels, globally disjoint public account handles and exclusion of all
prior-pilot accounts. Does not output handles or raw PGNs.
"""
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path
import tempfile
import pyarrow.parquet as pq

def digest(x):return hashlib.sha256(x).hexdigest()
def jhash(x):return digest(json.dumps(x,separators=(",",":"),ensure_ascii=False).encode())
def load(p):return json.loads(p.read_text())
def first_result(x):return x.get("Result")

def main(raw,prior_raw,prior_results,new_results):
    previous=load(prior_results/"selection.json")
    current=load(new_results/"selection.json")
    ext=load(raw/"extraction-evidence.json")
    if current["excludedPriorSelectionHash"]!=previous["selectionHash"] or current["extractionEvidenceSha"]!=digest((raw/"extraction-evidence.json").read_bytes()):
        raise ValueError("source identity mismatch")
    if jhash(current["selection"])!=current["selectionHash"]:
        raise ValueError("selection hash mismatch")
    outcomes=load(new_results/"outcome-labels.json")
    if outcomes["selectionHash"]!=current["selectionHash"]:
        raise ValueError("outcome label hash mismatch")
    prior_names=set()
    for period in previous["periods"]:
        month=period["month"]
        compressed=(prior_raw/(month+".partial.zst")).read_bytes()
        if len(compressed)!=1048576 or digest(compressed)!=period["sha"]:raise ValueError("wrong prior source")
        blocks=[b for b in re.split(r'(?m)(?=^\[Event ")',(prior_raw/(month+".raw.pgn")).read_text()) if b.strip()]
        for sel in [x for x in previous["selection"] if x["month"]==month]:
            h=dict(re.findall(r'(?m)^\[(\w+) "([^"]*)"\]',blocks[sel["sourceFrame"]]))
            if digest((previous["seed"]+"-game:"+h["Site"].replace("/game/","/")).encode())!=sel["key"]:
                raise ValueError("wrong prior game identity")
            for name in (h["White"],h["Black"]):
                normalized=name.strip().casefold()
                if not normalized or normalized in prior_names:raise ValueError("prior account repeated")
                prior_names.add(normalized)
    if len(prior_names)!=734:raise ValueError("wrong prior sample")
    found=set();names=set();by=Counter();windows=[]
    verified_ranges=0
    all_groups=0
    spans=Counter()
    largest_range=0
    for shard in ext["shards"]:
        wanted=[x for x in current["selection"] if x["source"]["path"]==shard["shard"]]
        receipts=shard["footerRanges"]+[g["range"] for g in shard["groupReceipts"]]
        with tempfile.TemporaryDirectory(prefix="oc-broad-audit-") as td:
            p=Path(td)/"proof.parquet"
            with p.open("wb") as out:
                out.truncate(shard["shardBytes"]);out.seek(0);out.write(b"PAR1")
                for receipt in receipts:
                    if receipt["path"]!=shard["shard"] or receipt["fullShardLfsSha256"]!=shard["shardLfsSha256"] or receipt["fullShardBytes"]!=shard["shardBytes"] or receipt["status"]!=206:
                        raise ValueError("invalid range provenance")
                    key=receipt["path"]+f":{receipt['first']}-{receipt['last']}"
                    b=(raw/"ranges"/(digest(key.encode())+".bin")).read_bytes()
                    if len(b)!=receipt["last"]-receipt["first"]+1 or len(b)!=receipt["bytes"] or digest(b)!=receipt["sha256"]:
                        raise ValueError("range hash/length mismatch")
                    out.seek(receipt["first"]);out.write(b)
                    verified_ranges+=1;largest_range=max(largest_range,len(b))
            pf=pq.ParquetFile(p)
            if pf.metadata.num_rows!=shard["numRows"] or pf.metadata.num_row_groups!=shard["numRowGroups"]:
                raise ValueError("metadata mismatch")
            for proof in shard["groupReceipts"]:
                group=proof["index"]
                rows=pf.read_row_group(group,columns=["Event","Site","White","Black","WhiteTitle","BlackTitle","WhiteElo","BlackElo","UTCDate","UTCTime","Result","TimeControl","Termination","movetext"]).to_pylist()
                times=[r["UTCDate"].isoformat()+"T"+r["UTCTime"].isoformat()+"Z" for r in rows]
                if len(rows)!=proof["rows"] or min(times)!=proof["firstUtc"] or max(times)!=proof["lastUtc"]:
                    raise ValueError("group time span mismatch")
                all_groups+=1;windows.append((shard["month"],min(times),max(times)))
                for s in [i for i in wanted if i["source"]["group"]==group]:
                    row=rows[s["source"]["row"]]
                    key=digest((current["seed"]+"-game:"+row["Site"].replace("/game/","/")).encode())
                    if key!=s["key"] or key in found or s["pool"]!=re.fullmatch(r"Rated (Bullet|Blitz|Rapid) game",row["Event"])[1].lower():
                        raise ValueError("source game identity/pool mismatch")
                    if s["ratings"]!=[row["WhiteElo"],row["BlackElo"]] or s["timeControl"]!=row["TimeControl"] or s["utc"]!=times[s["source"]["row"]]:
                        raise ValueError("source rating/date/clock label mismatch")
                    if row["WhiteTitle"]=="BOT" or row["BlackTitle"]=="BOT" or row["Termination"] in {"Abandoned","Rules infraction"}:
                        raise ValueError("ineligible source game selected")
                    if outcomes["results"][key]!=row["Result"] or not row["movetext"].strip().endswith(row["Result"]):
                        raise ValueError("source outcome mismatch")
                    for player in [row["White"],row["Black"]]:
                        name=player.strip().casefold()
                        if name in names or name in prior_names:raise ValueError("overlapping player")
                        names.add(name)
                    found.add(key);by[s["split"]+"/"+s["pool"]]+=1
                    spans[s["utc"][:10]]+=1
    if len(found)!=len(current["selection"]) or len(names)!=2*len(found) or len(names)!=current["globalDistinctPlayers"] or set(outcomes["results"])!=found:
        raise ValueError("not all selected games audited")
    result={"method":"Direct independent Parquet range reconstruction; no candidate JSONL or JavaScript selector input",
        "selectionHash":current["selectionHash"],"verifiedRangeReceipts":verified_ranges,
        "verifiedRowGroups":all_groups,"largestRangeBytes":largest_range,
        "games":len(found),"ownDistinctHandles":len(names),"excludedPriorDistinctHandles":len(prior_names),
        "overlapWithinStudy":0,"overlapWithPrior":0,"poolSplitCounts":dict(by),
        "selectedDistinctDates":len(spans),"selectedDateCounts":dict(sorted(spans.items())),
        "groupTimeWindows":[{"month":m,"firstUtc":a,"lastUtc":b} for m,a,b in windows],
        "limitation":"Source/label/identity audit only. Stable human identity, legitimate play and intrinsic performance cannot be inferred."}
    (new_results/"selection-audit.json").write_text(json.dumps(result,indent=2)+"\n")
    print(json.dumps({k:v for k,v in result.items() if k not in ("groupTimeWindows","selectedDateCounts")},indent=2))

if __name__=="__main__":
    main(*(Path(x) for x in sys.argv[1:]))
