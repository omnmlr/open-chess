#!/usr/bin/env python3
"""Bounded, pinned official CC0 Lichess Parquet extraction for research only.

Requires pyarrow==22.0.0 in a research environment. Fetches only footer and
chosen row-group byte ranges. Explicit 150 MB aggregate range budget; no
full-shard downloads, accounts, API token, or application dependency.
Candidate rows (including public handles) stay in a local temporary dir;
do not commit them. Receipts contain source digests and aggregate windows.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import quote

import pyarrow.parquet as pq

REPO = "https://huggingface.co/datasets/Lichess/standard-chess-games"
REV = "de4e636eddf568a9394cc01fb0b9e1da04a6babf"
API = "https://huggingface.co/api/datasets/Lichess/standard-chess-games/tree"
PERIODS = {"2025-01":"train","2025-02":"train","2025-04":"validation",
           "2025-05":"validation","2025-08":"test","2025-09":"test"}
SEED = "openchess-broad-parquet-v1"
CAP = 150_000_000
# The one metadata-only feasibility footer already consumed 5,562,508 bytes.
PROBE_RANGE_BYTES = 5_562_508
COLS = ["Event","Site","White","Black","Result","WhiteTitle","BlackTitle",
        "WhiteElo","BlackElo","UTCDate","UTCTime","ECO","Termination",
        "TimeControl","movetext"]

def sha(b):return hashlib.sha256(b).hexdigest()
def rank(s):return sha((SEED+":"+s).encode())
def compact(x):return json.dumps(x,sort_keys=True,separators=(",",":"),default=str)
def atomic(path, obj):
    t=path.with_suffix(".tmp")
    t.write_text(json.dumps(obj,indent=2,default=str)+"\n")
    t.replace(path)

def curl(url,out,limit,byte_range=None,headers=None):
    args=["curl","-fLsS","--max-time","120","--max-filesize",str(limit),
          "--retry","0","-o",str(out)]
    if byte_range:args+=["--range",byte_range,"-D",str(headers)]
    args.append(url)
    subprocess.run(args,check=True)
    return out.read_bytes()

def tree_for(period,root):
    year,month=period.split("-")
    cache=root/("tree-"+period+".json")
    if not cache.exists():
        url=f"{API}/{REV}/data/year%3D{year}/month%3D{month}?limit=100"
        curl(url,cache,2_000_000)
    obj=json.loads(cache.read_text())
    files=[x for x in obj if x.get("type")=="file" and re.search(r"train-\d+-of-\d+\.parquet$",x["path"])]
    files.sort(key=lambda x:x["path"])
    if not files or len(files)!=int(files[0]["path"].split("-of-")[1].split(".")[0]):
        raise ValueError("incomplete shard listing")
    for x in files:
        if x["size"]!=x["lfs"]["size"] or not re.fullmatch("[0-9a-f]{64}",x["lfs"]["oid"]):
            raise ValueError("missing pinned LFS shard identity")
    return files

def pick_thirds(seq,key):
    return [min(seq[len(seq)*i//3:len(seq)*(i+1)//3],key=key) for i in range(3)]

def pick_halves(n,key):
    return [min(range(n*i//2,n*(i+1)//2),key=key) for i in range(2)]

def range_fetch(root,state,shard,first,last,label):
    size=shard["size"]; path=shard["path"]; expected=last-first+1
    if first<0 or last>=size or expected<=0:raise ValueError("invalid requested range")
    k=path+f":{first}-{last}"
    filename=root/"ranges"/(sha(k.encode())+".bin")
    if k in state["completed"]:
        b=filename.read_bytes();r=state["completed"][k]
        if len(b)!=expected or sha(b)!=r["sha256"]:raise ValueError("range cache digest mismatch")
        return b,r
    if state["rangeAttemptedBytes"]+expected>CAP:
        raise RuntimeError("bounded aggregate range budget would be exceeded")
    # Charge requested bytes even on failure. No unbounded retry.
    state["rangeAttemptedBytes"]+=expected
    atomic(root/"range-ledger.json",state)
    temp=filename.with_suffix(".tmp")
    hdr=filename.with_suffix(".headers")
    url=f"{REPO}/resolve/{REV}/{quote(path,safe='/')}"
    try:
        b=curl(url,temp,expected,f"{first}-{last}",hdr)
        # Redirect links are never retained. Require final HTTP 206 and exact
        # range + total shard size, not merely a successful status.
        h=hdr.read_text(errors="replace").splitlines()
        starts=[i for i,l in enumerate(h) if l.startswith("HTTP/")]
        last_response=h[starts[-1]:]
        if not re.match(r"HTTP/[^ ]+ 206(?:\s|$)",last_response[0]) or not any(
            re.fullmatch(fr"content-range: bytes {first}-{last}/{size}",line,re.I)
            for line in last_response) or len(b)!=expected:
            raise ValueError("not an exact partial-content response")
        temp.replace(filename)
        rec={"path":path,"label":label,"first":first,"last":last,"bytes":expected,
             "sha256":sha(b),"fullShardLfsSha256":shard["lfs"]["oid"],
             "fullShardBytes":size,"status":206}
        state["completed"][k]=rec
        atomic(root/"range-ledger.json",state)
        print(f"received {label}: {expected} bytes, total requested {state['rangeAttemptedBytes']}",flush=True)
        return b,rec
    finally:
        for f in (temp,hdr):
            if f.exists():f.unlink()

def metadata_for(root,state,shard):
    size=shard["size"]
    trailer,t=range_fetch(root,state,shard,size-8,size-1,"footer-trailer")
    if trailer[4:]!=b"PAR1":raise ValueError("not Parquet trailer")
    n=int.from_bytes(trailer[:4],"little")
    if n<1 or n>12_000_000 or n+8>size:raise ValueError("unexpected footer length")
    footer,f=range_fetch(root,state,shard,size-n-8,size-1,"footer")
    sparse=root/"sparse.parquet"
    with sparse.open("wb") as out:
        out.write(b"PAR1");out.seek(size-len(footer));out.write(footer)
    return sparse,[t,f]

def exact_group_range(group):
    starts=[];ends=[]
    for col in (group.column(i) for i in range(group.num_columns)):
        start=min(x for x in [col.data_page_offset,col.dictionary_page_offset] if x is not None)
        starts.append(start);ends.append(start+col.total_compressed_size)
    return min(starts),max(ends)-1

def clean_row(row,period,shard,groupidx,idx):
    if not re.fullmatch(r"Rated (Bullet|Blitz|Rapid) game",row.get("Event") or ""):return None
    if not (row.get("White") and row.get("Black") and row.get("Site") and row.get("movetext")):return None
    if row.get("WhiteTitle")=="BOT" or row.get("BlackTitle")=="BOT":return None
    if row.get("Termination") in {"Abandoned","Rules infraction"}:return None
    if row.get("Result") not in {"1-0","0-1","1/2-1/2"}:return None
    if not isinstance(row.get("WhiteElo"),int) or not isinstance(row.get("BlackElo"),int):return None
    if not all(600<=row[x]<=2600 for x in ["WhiteElo","BlackElo"]) or abs(row["WhiteElo"]-row["BlackElo"])>400:return None
    date=row["UTCDate"].isoformat();time=row["UTCTime"].isoformat()
    if not date.startswith(period):raise ValueError("Source partition date mismatch")
    return {**{x:row[x] for x in COLS if x not in {"UTCDate","UTCTime","WhiteTitle","BlackTitle"}},
        "UTCDate":date,"UTCTime":time,
        "_source":{"path":shard["path"],"group":groupidx,"row":idx,"month":period,"split":PERIODS[period]}}

def process_shard(root,state,shard,period):
    shard_hash=sha(shard["path"].encode())
    out=root/"candidates"/(shard_hash+".jsonl")
    proof_path=root/"candidates"/(shard_hash+".proof.json")
    if out.exists() and proof_path.exists():
        proof=json.loads(proof_path.read_text())
        if sha(out.read_bytes())!=proof["candidateSha256"]:raise ValueError("candidate cache tampered")
        return proof
    sparse,footer_receipts=metadata_for(root,state,shard)
    rows=[];groups=[]
    try:
        pf=pq.ParquetFile(sparse)
        n=pf.metadata.num_row_groups
        if n<2 or not all(c in pf.schema.names for c in COLS):raise ValueError("unexpected parquet schema")
        chosen=pick_halves(n,lambda i:rank(f"{period}:{shard['path']}:group:{i}"))
        # Freeze group indices solely from the pinned file path and count,
        # before decoding any row or seeing the chosen game's result.
        for i in chosen:
            rg=pf.metadata.row_group(i)
            first,last=exact_group_range(rg)
            b,receipt=range_fetch(root,state,shard,first,last,"rowgroup-"+str(i))
            with sparse.open("r+b") as f:
                f.seek(first);f.write(b)
            # Reopen so no stale page cache can read a sparse hole.
            data=pq.ParquetFile(sparse).read_row_group(i,columns=COLS).to_pylist()
            if len(data)!=rg.num_rows:raise ValueError("row-group row count mismatch")
            dates=[r["UTCDate"].isoformat()+"T"+r["UTCTime"].isoformat()+"Z" for r in data]
            accepted=0
            for ix,r in enumerate(data):
                c=clean_row(r,period,shard,i,ix)
                if c is not None:rows.append(c);accepted+=1
            groups.append({"index":i,"rows":len(data),"firstUtc":min(dates),"lastUtc":max(dates),
                           "metadataEligibleCandidates":accepted,"range":receipt})
        payload="".join(compact(r)+"\n" for r in rows).encode()
        t=out.with_suffix(".tmp");t.write_bytes(payload);t.replace(out)
        proof={"month":period,"split":PERIODS[period],"shard":shard["path"],"shardBytes":shard["size"],
               "shardLfsSha256":shard["lfs"]["oid"],"numRows":pf.metadata.num_rows,"numRowGroups":n,
               "footerRanges":footer_receipts,"groupReceipts":groups,"candidateSha256":sha(payload),
               "candidateRows":len(rows)}
        atomic(proof_path,proof)
        return proof
    finally:
        if sparse.exists():sparse.unlink()

def main():
    p=argparse.ArgumentParser();p.add_argument("root",type=Path);args=p.parse_args()
    root=args.root;root.mkdir(parents=True,exist_ok=True)
    for name in ("ranges","candidates"): (root/name).mkdir(exist_ok=True)
    ledger=root/"range-ledger.json"
    state=json.loads(ledger.read_text()) if ledger.exists() else {
        "version":1,"seed":SEED,"datasetRevision":REV,"rangeCapBytes":CAP,
        "rangeAttemptedBytes":PROBE_RANGE_BYTES,"completed":{}}
    if state["seed"]!=SEED or state["datasetRevision"]!=REV or state["rangeCapBytes"]!=CAP:
        raise ValueError("different extraction protocol")
    proofs=[];paths=[]
    # All 18 chosen shards are predeclared by pinned file listing and hash
    # within chronological file-index thirds, independent of game contents.
    for month in PERIODS:
        seq=tree_for(month,root)
        picked=pick_thirds(seq,lambda x:rank(month+":"+x["path"]))
        for s in picked:paths.append((month,s))
    readme=root/"dataset-card.md"
    if not readme.exists():
        curl(f"{REPO}/resolve/{REV}/README.md",readme,1_000_000)
    card=readme.read_bytes()
    if not re.search(rb"(?m)^license:\s*cc0-1\.0\s*$",card):
        raise ValueError("pinned dataset card does not declare expected CC0")
    plan={"version":1,"seed":SEED,"dataset":REPO,"revision":REV,"license":"CC0-1.0",
          "datasetCardSha256":sha(card),
          "periods":PERIODS,"rangeCapBytes":CAP,
          "chosenShards":[{"month":m,"path":s["path"],"bytes":s["size"],"lfsSha256":s["lfs"]["oid"]} for m,s in paths]}
    planfile=root/"extraction-plan.json"
    if planfile.exists() and compact(json.loads(planfile.read_text()))!=compact(plan):raise ValueError("plan drift")
    atomic(planfile,plan)
    for month,shard in paths:
        proof=process_shard(root,state,shard,month)
        proofs.append(proof)
        print(f"complete {len(proofs)}/{len(paths)} {month} {shard['path']} {proof['candidateRows']} candidates",flush=True)
    summary={**plan,"rangeAttemptedBytes":state["rangeAttemptedBytes"],"pyarrowVersion":__import__('pyarrow').__version__,
             "shards":proofs,"totalRawRows":sum(g["rows"] for s in proofs for g in s["groupReceipts"]),
             "totalMetadataEligibleCandidates":sum(s["candidateRows"] for s in proofs)}
    atomic(root/"extraction-evidence.json",summary)
    print(json.dumps({"shards":len(proofs),"rangeAttemptedBytes":state["rangeAttemptedBytes"],
                     "rows":summary["totalRawRows"],"candidates":summary["totalMetadataEligibleCandidates"]}),flush=True)

if __name__=="__main__":main()
