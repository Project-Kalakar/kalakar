#!/usr/bin/env python3
"""DM-17 · SVC-18 Audit · the second implementation of the leaf and the root.

Written from DM-17 §05's specification, not from the SQL: it reads raw column
values, encodes them itself, and builds the tree by RFC 6962's recursive split
where the database folds bottom-up. If the two ever disagree, a root anchored
in S3 is a checksum of one program rather than evidence (DM-07's lesson).

Usage: DM-17_merkle_verify.py "<psql connection options>"
Exits non-zero if any assertion fails.
"""
import hashlib, json, subprocess, sys, unicodedata
from datetime import datetime, timezone

CONN = sys.argv[1] if len(sys.argv) > 1 else "-h /tmp -p 5433 -U postgres -d kalakar_audit"
results = []

def sql(q):
    out = subprocess.run(["bash", "-c", f"psql -X -q {CONN} -At"], input=q,
                         capture_output=True, text=True, check=True).stdout
    return [line for line in out.splitlines() if line]

def check(name, ok, detail=""):
    results.append((name, ok, detail))

# ---- §05, as written: presence byte, NFC UTF-8, 0x1F between, 0x1E at the end
def text(v):
    if v is None:
        return b"\x00"
    return b"\x01" + unicodedata.normalize("NFC", v).encode("utf-8")

def ts(v):
    if v is None:
        return b"\x00"
    d = datetime.fromisoformat(v).astimezone(timezone.utc)
    return text(d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond:06d}Z")

def amap(m):
    if m is None:
        return b"\x00"
    entries = sorted((unicodedata.normalize("NFC", k).encode("utf-8"), v) for k, v in m.items())
    return b"\x01" + b"\x1c".join(k + b"\x1d" + text(v) for k, v in entries)

FIELDS = [("audit_id", text), ("event_id", text), ("occurred_at", ts), ("recorded_at", ts),
          ("anchor_date", text), ("service_id", text), ("entity_type", text),
          ("entity_id", text), ("entity_id_pattern", text), ("action", text),
          ("change_kind", text), ("retention_class", text), ("actor", text),
          ("on_behalf_of", text), ("permission_used", text), ("granted_via", text),
          ("role_id", text), ("session_id", text), ("elevation", text),
          ("elevation_id", text), ("approved_by", text), ("ip_token", text),
          ("user_agent_token", text), ("before_state", amap), ("after_state", amap),
          ("correlation_id", text), ("causation_id", text), ("is_synthetic", None)]

def leaf(row):
    parts = []
    for name, enc in FIELDS:
        v = row[name]
        if name == "is_synthetic":
            parts.append(text("true" if v else "false"))
        else:
            parts.append(enc(v))
    return hashlib.sha256(b"\x00" + b"\x1f".join(parts) + b"\x1e").digest()

def mth(leaves):  # RFC 6962 §2.1, the recursive definition
    n = len(leaves)
    if n == 0:
        return hashlib.sha256(b"").digest()
    if n == 1:
        return leaves[0]
    k = 1
    while k * 2 < n:
        k *= 2
    return hashlib.sha256(b"\x01" + mth(leaves[:k]) + mth(leaves[k:])).digest()

# ---- Y01: every stored leaf, recomputed from its raw row in this language
rows = [json.loads(r) for r in sql(
    "SET TimeZone = 'UTC'; SELECT row_to_json(r) FROM app.audit_record r ORDER BY audit_id;")]
bad = [r["audit_id"] for r in rows
       if leaf(r).hex() != r["leaf_hash"].replace("\\x", "")]
check(f"Y01 all {len(rows)} stored leaves recompute in Python", not bad, ",".join(bad[:3]))

# ---- Y02…: each day's root, by the split definition, against the database
kept = {}
for line in sql("SELECT anchor_date, audit_id, encode(leaf_hash, 'hex') "
                "FROM app.audit_disposal_leaf;"):
    d, a, h = line.split("|")
    kept.setdefault(d, []).append((a, bytes.fromhex(h)))
days = sorted({r["anchor_date"] for r in rows} | set(kept))
for i, d in enumerate(days, start=2):
    leaves = sorted([(r["audit_id"], leaf(r)) for r in rows if r["anchor_date"] == d]
                    + kept.get(d, []))
    root = mth([h for _, h in leaves]).hex()
    db = sql(f"SELECT encode(app.audit_day_root('{d}'), 'hex');")[0]
    check(f"Y{i:02d} root of {d} ({len(leaves)} leaves) agrees", root == db, f"{root} vs {db}")
n = len(days) + 2

# ---- every anchor written agrees with the recomputed root
for line in sql("SELECT anchor_date, leaf_count, encode(merkle_root, 'hex') "
                "FROM app.merkle_anchor ORDER BY 1;"):
    d, cnt, r = line.split("|")
    leaves = sorted([(x["audit_id"], leaf(x)) for x in rows if x["anchor_date"] == d]
                    + kept.get(d, []))
    check(f"Y{n:02d} anchor {d} matches {len(leaves)} recomputed leaves",
          int(cnt) == len(leaves) and mth([h for _, h in leaves]).hex() == r)
    n += 1

# ---- tree shapes: bottom-up (SQL) and split (Python) agree for 0…17 leaves
for size in range(0, 18):
    ls = [hashlib.sha256(f"leaf-{size}-{j}".encode()).digest() for j in range(size)]
    arr = "ARRAY[" + ",".join(f"'\\x{h.hex()}'::bytea" for h in ls) + "]::bytea[]"
    db = sql(f"SELECT encode(app.merkle_root({arr if ls else chr(39)+'{}'+chr(39)+'::bytea[]'}), 'hex');")[0]
    check(f"Y{n:02d} a tree of {size} leaves: both definitions agree", mth(ls).hex() == db)
    n += 1

# ---- display IDs: Crockford base32, written here from DM-00 §06 alone
ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
def crockford(u):
    v = int(u.replace("-", ""), 16)
    return "".join(ALPHA[(v >> (5 * (25 - i))) & 31] for i in range(26))
db_ids = dict(line.split("|") for line in sql(
    "SELECT audit_id, app.uuid_to_crockford(audit_id) FROM app.audit_record;"))
check(f"Y{n:02d} all {len(db_ids)} display IDs encode alike in both languages",
      all(crockford(u) == c for u, c in db_ids.items()))
n += 1

# ---- the verifier can fail: one character changed, the leaf no longer matches
t = dict(rows[0]); t["entity_id"] = t["entity_id"][:-1] + ("X" if t["entity_id"][-1] != "X" else "Y")
check(f"Y{n:02d} a row with one character changed no longer matches its leaf",
      leaf(t).hex() != rows[0]["leaf_hash"].replace("\\x", ""))

for name, ok, detail in results:
    if not ok:
        print("FAIL", name, detail)
print(f"merkle_verify: {sum(ok for _, ok, _ in results)} passed, "
      f"{sum(not ok for _, ok, _ in results)} failed, {len(results)} total")
sys.exit(0 if all(ok for _, ok, _ in results) else 1)
