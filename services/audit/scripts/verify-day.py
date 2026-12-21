"""DM-17 §05. Read ordered JSON lines from the service, emit only count and root."""

from datetime import datetime, timezone
from hashlib import sha256
import json
import sys
from unicodedata import normalize

COLUMNS = """
audit_id event_id occurred_at recorded_at anchor_date service_id entity_type
entity_id entity_id_pattern action change_kind retention_class actor on_behalf_of
permission_used granted_via role_id session_id elevation elevation_id approved_by
ip_token user_agent_token before_state after_state correlation_id causation_id
is_synthetic
""".split()


def utf8(value):
    return normalize("NFC", value).encode("utf-8")


def encode(value):
    if value is None:
        return b"\x00"
    if isinstance(value, dict):
        entries = sorted((utf8(k), encode(v)) for k, v in value.items())
        return b"\x01" + b"\x1c".join(k + b"\x1d" + v for k, v in entries)
    if isinstance(value, bool):
        value = "true" if value else "false"
    return b"\x01" + utf8(value)


def recompute(row):
    for name in ("recorded_at", "occurred_at"):
        instant = datetime.fromisoformat(row[name]).astimezone(timezone.utc)
        row[name] = instant.strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    body = b"\x1f".join(encode(row[key]) for key in COLUMNS)
    return sha256(b"\x00" + body + b"\x1e").digest()


def root(nodes, start, length):
    """Split at the largest power of two strictly below length (RFC 6962 §2.1)."""
    if length == 0:
        return sha256(b"").digest()
    if length == 1:
        return nodes[start]
    left = 1 << ((length - 1).bit_length() - 1)
    a = root(nodes, start, left)
    b = root(nodes, start + left, length - left)
    return sha256(b"\x01" + a + b).digest()


def verify(stream):
    nodes = []
    previous = ""
    for line in stream:
        item = json.loads(line)
        if item["id"] <= previous:
            raise ValueError("out of order")
        previous = item["id"]
        saved = bytes.fromhex(item["saved"])
        if len(saved) != 32:
            raise ValueError("bad length")
        # Disposal leaves survive without raw state. They still occupy their original position.
        row = item["record"]
        if row is not None and (row["audit_id"] != previous or recompute(row) != saved):
            raise ValueError("leaf mismatch")
        nodes.append(saved)
    print(len(nodes), root(nodes, 0, len(nodes)).hex())


if __name__ == "__main__":
    verify(sys.stdin.buffer)
