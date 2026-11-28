#!/usr/bin/env python3
"""DM-17 · SVC-16 Analytics · behavioural tests · ClickHouse 18.16.1 · revision 1.2

Run against a freshly built schema (DM-17_analytics_schema.sql) with the users
in DM-17_analytics_users.xml. A refusal passes only if the server's error code
AND the text naming the cause both match what the assertion claims — the
store's version of the refusal audit. F-series assertions record what 18.16
does NOT refuse: each passes only while the floor is still observed, so a
server that starts refusing turns them red and the document is updated.
"""
import json, os, re, subprocess, sys, time

ENV = {**os.environ, "TZ": "UTC"}
CLIENT = os.environ.get("CLICKHOUSE_CLIENT", "clickhouse-client")
USERS = {"app": ("kalakar_analytics_app", "build-sandbox-app"),
         "reader": ("kalakar_analytics_reader", "build-sandbox-reader"),
         "migrator": ("kalakar_analytics_migrator", "build-sandbox-migrator")}
results = []

def run(user, query, data=None):
    u, p = USERS[user]
    r = subprocess.run([CLIENT, "--user", u, "--password", p, "-q", query],
                       input=data, capture_output=True, text=True, env=ENV)
    m = re.search(r"Code: (\d+)\. DB::Exception: (?:Received from [^.]+\. DB::Exception: )?(.*)",
                  r.stderr)
    return (r.returncode == 0, r.stdout.strip(), (int(m.group(1)), m.group(2)) if m else None)

def rec(name, ok, detail=""):
    results.append((name, ok, detail))

def no(name, user, query, code, text, data=None):
    ok, out, err = run(user, query, data)
    rec(name, (not ok) and err is not None and err[0] == code and text in err[1],
        "accepted" if ok else f"{err}")

def yes(name, user, query, data=None):
    ok, out, err = run(user, query, data)
    rec(name, ok, f"{err}")

def val(user, query):
    ok, out, err = run(user, query)
    if not ok:
        raise RuntimeError(f"{query}: {err}")
    return out

def eq(name, user, query, expected):
    try:
        got = val(user, query)
    except RuntimeError as e:
        got = str(e)
    rec(name, got == expected, f"got {got!r}, expected {expected!r}")

def land(table, rows, user="app"):
    data = "\n".join(json.dumps(r) for r in rows)
    return run(user, f"INSERT INTO kalakar_analytics_landing.{table} FORMAT JSONEachRow", data)

def uid(n):
    return f"0192a000-0000-7000-8000-{n:012d}"

# The IST day D is 2026-10-12; 06:30 UTC is noon IST that day.
def at(day, hhmm="06:30:00"):
    return f"2026-10-{day:02d} {hhmm}"

def order(n, etype, oid, day, **kw):
    r = {"event_id": uid(n), "event_type": etype, "order_id": oid, "shipment_id": None,
         "occurred_at": at(day), "is_synthetic": 0, "gross_minor": None,
         "currency_code": None, "promised_earliest": None, "promised_latest": None,
         "return_accepted": None}
    r.update(kw)
    return r

# ===================================================== L · the landing shape
ok, _, err = land("order_event", [
    order(1, "OrderPlaced", "order_A", 12, promised_earliest="2026-10-18",
          promised_latest="2026-10-20"),
    order(2, "OrderPlaced", "order_B", 12, promised_earliest="2026-10-18",
          promised_latest="2026-10-20"),
    order(3, "OrderPaid", "order_A", 12, gross_minor=200000, currency_code="INR"),
    order(4, "OrderPaid", "order_B", 12, gross_minor=100000, currency_code="INR"),
    order(5, "OrderPaid", "order_C", 12, gross_minor=300000, currency_code="INR"),
    order(6, "OrderDelivered", "order_A", 19, shipment_id="shipment_A1"),
    order(7, "OrderDelivered", "order_B", 22, shipment_id="shipment_B1"),
    order(8, "ReturnReceived", "order_B", 25, return_accepted=1)])
rec("L01 the ingest credential lands eight order events", ok, f"{err}")
eq("L02 and all eight reach the fact table", "reader",
   "SELECT count() FROM kalakar_analytics.order_event FINAL", "8")
no("L03 a field the table does not declare is refused", "app",
   "INSERT INTO kalakar_analytics_landing.order_event FORMAT JSONEachRow", 117,
   "Unknown field found while parsing JSONEachRow format: buyer_email",
   json.dumps({**order(9, "OrderPaid", "order_D", 12), "buyer_email": "a@b.in"}))
no("L04 an event type the projection does not know is refused", "app",
   "INSERT INTO kalakar_analytics_landing.order_event FORMAT JSONEachRow", 49,
   "Unknown element 'OrderShipped'", json.dumps(order(10, "OrderShipped", "order_D", 12)))
no("L05 an amount that is not a number is refused", "app",
   "INSERT INTO kalakar_analytics_landing.order_event FORMAT JSONEachRow", 27,
   "while read the value of key gross_minor",
   json.dumps(order(11, "OrderPaid", "order_D", 12, gross_minor="lots")))
before = val("reader", "SELECT count() FROM kalakar_analytics.order_event FINAL")
land("order_event", [order(12, "OrderPaid", "order_CANARY", 26, gross_minor=99900,
                           currency_code="INR", is_synthetic=1)])
eq("L06 a synthetic order never reaches the facts (DM-00 §20)", "reader",
   "SELECT count() FROM kalakar_analytics.order_event FINAL", before)
eq("L07 but moves the watermark: the canary keeps freshness honest", "reader",
   "SELECT toString(current_to) FROM kalakar_analytics.watermark "
   "WHERE projection = 'order_event'", at(26))
land("order_event", [order(3, "OrderPaid", "order_A", 12, gross_minor=200000,
                           currency_code="INR")])
eq("L08 a redelivered event is one row once collapsed (FINAL)", "reader",
   "SELECT count() FROM kalakar_analytics.order_event FINAL WHERE event_id = "
   f"toUUID('{uid(3)}')", "1")
eq("L09 an event at 19:00 UTC belongs to the next IST day", "reader",
   "SELECT toString(toDate(toDateTime('2026-10-11 19:00:00', 'UTC'), 'Asia/Kolkata'))",
   "2026-10-12")
eq("L10 the IST day is computed on the way in, not by the reader", "reader",
   f"SELECT toString(occurred_date) FROM kalakar_analytics.order_event FINAL "
   f"WHERE event_id = toUUID('{uid(1)}')", "2026-10-12")

land("order_event", [order(13, "OrderPaid", "order_E", 11, gross_minor=50000,
                           currency_code="INR", is_synthetic=1)])
eq("L11 a late block of older events cannot move the watermark backwards", "reader",
   "SELECT toString(current_to) FROM kalakar_analytics.watermark "
   "WHERE projection = 'order_event'", at(26))

# =========================================== the other projections' fixtures
land("order_allocation", [
    {"event_id": uid(1), "order_id": "order_A", "piece_id": "piece_P1", "occurred_at": at(12), "is_synthetic": 0},
    {"event_id": uid(1), "order_id": "order_A", "piece_id": "piece_P2", "occurred_at": at(12), "is_synthetic": 0},
    {"event_id": uid(2), "order_id": "order_B", "piece_id": "piece_P3", "occurred_at": at(12), "is_synthetic": 0}])
def hub(n, etype, piece, day, verdict=None):
    return {"event_id": uid(n), "event_type": etype, "piece_id": piece, "verdict": verdict,
            "reason_code": None if verdict != "failed_major" else "QC.MATERIAL_MISMATCH",
            "occurred_at": at(day), "is_synthetic": 0}
land("hub_event", [hub(21, "QCPassed", "piece_P1", 13, "passed"),
                   hub(22, "QCFailed", "piece_P2", 13, "failed_major"),
                   hub(23, "QCPassed", "piece_P3", 13, "passed"),
                   hub(24, "ItemDispatched", "piece_P1", 13),
                   hub(25, "ItemDispatched", "piece_P2", 14),
                   hub(26, "ItemDispatched", "piece_P3", 13)])
def piece(pid, ver, artisan, craft, state, location):
    return {"event_id": uid(100 + ver), "piece_id": pid, "aggregate_version": ver,
            "artisan_id": artisan, "craft_id": craft, "cluster_id": "cluster_kullu",
            "state": state, "location": location, "agreed_payout_minor": 110500,
            "shop_price_minor": 200000, "occurred_at": at(12), "is_synthetic": 0}
land("piece_state", [piece("piece_P1", 1, "artisan_A1", "craft_C1", "listed", "at_hub"),
                     piece("piece_P1", 4, "artisan_A1", "craft_C1", "dispatched", "with_courier"),
                     piece("piece_P2", 3, "artisan_A1", "craft_C1", "rejected", "at_hub"),
                     piece("piece_P3", 3, "artisan_A2", "craft_C2", "dispatched", "with_courier"),
                     piece("piece_P4", 2, "artisan_A2", "craft_C2", "listed", "at_hub"),
                     piece("piece_P5", 2, "artisan_A1", "craft_C1", "listed", "with_artisan"),
                     piece("piece_P6", 2, "artisan_A1", "craft_C1", "listed", "with_artisan"),
                     piece("piece_P7", 2, "artisan_A2", "craft_C2", "listed", "with_artisan"),
                     piece("piece_P8", 9, "artisan_A1", "craft_C1", "delivered", "with_customer"),
                     piece("piece_P9", 9, "artisan_A1", "craft_C1", "delivered", "with_customer"),
                     piece("piece_PA", 9, "artisan_A2", "craft_C2", "returned", "at_hub")])
land("piece_state", [piece("piece_P4", 1, "artisan_A2", "craft_C2", "documented", "at_hub")])
land("artisan_reliability", [
    {"event_id": uid(41), "artisan_id": "artisan_A1", "reliability_score_bp": 9000,
     "pieces_in_window": 14, "occurred_at": at(12), "is_synthetic": 0},
    {"event_id": uid(42), "artisan_id": "artisan_A2", "reliability_score_bp": 0,
     "pieces_in_window": 0, "occurred_at": at(12), "is_synthetic": 0}])
land("notification_event", [
    {"event_id": uid(50 + i), "event_type": t, "notification_id": f"notif_N{i}",
     "category": "order_update", "recipient_kind": "buyer", "channel": "email",
     "occurred_at": at(12), "is_synthetic": 0}
    for i, t in enumerate(["NotificationSent"] * 3 + ["NotificationFailed"])])
land("ticket_event", [
    {"event_id": uid(60), "event_type": "TicketOpened", "ticket_id": "ticket_T1",
     "sla_class": "standard", "csat_score": None, "occurred_at": at(12), "is_synthetic": 0},
    {"event_id": uid(61), "event_type": "TicketOpened", "ticket_id": "ticket_T2",
     "sla_class": "grievance", "csat_score": None, "occurred_at": at(12), "is_synthetic": 0},
    {"event_id": uid(62), "event_type": "TicketEscalated", "ticket_id": "ticket_T1",
     "sla_class": None, "csat_score": None, "occurred_at": at(12), "is_synthetic": 0},
    {"event_id": uid(63), "event_type": "SlaBreached", "ticket_id": "ticket_T2",
     "sla_class": None, "csat_score": None, "occurred_at": at(12), "is_synthetic": 0},
    {"event_id": uid(64), "event_type": "CsatRecorded", "ticket_id": "ticket_T1",
     "sla_class": None, "csat_score": 4, "occurred_at": at(12), "is_synthetic": 0}])

def corp(n, etype, agg, day=12):
    return {"event_id": uid(n), "event_type": etype, "aggregate_id": agg,
            "occurred_at": at(day), "is_synthetic": 0}
land("corporate_event", [corp(70, "QuoteRequested", "quote_Q1"),
                         corp(71, "QuoteRequested", "quote_Q2"),
                         corp(72, "QuoteApproved", "quote_Q1"),
                         corp(73, "CorporateOrderConfirmed", "corpord_O1")])
land("corporate_event", [corp(70, "QuoteRequested", "quote_Q1")])
def stock(n, etype, item, lot=None, day=12):
    return {"event_id": uid(n), "event_type": etype, "supply_item_id": item,
            "lot_id": lot, "occurred_at": at(day), "is_synthetic": 0}
land("stock_event", [stock(80, "ReorderPointBreached", "item_TIN"),
                     stock(81, "ReorderPointBreached", "item_TIN"),
                     stock(82, "ReorderPointBreached", "item_BOX"),
                     stock(83, "LotExpired", "item_TEA", "lot_L1"),
                     stock(84, "StockReceived", "item_TEA", "lot_L2")])

# ======================================================== M · the metrics
eq("M01 average order value: three paid orders, ₹6,000 over three", "reader",
   "SELECT paid_orders, average_order_value_minor FROM kalakar_analytics.metric_order_daily "
   "WHERE occurred_date = '2026-10-12' FORMAT TSV", "3\t200000")
eq("M02 a redelivered payment did not count twice", "reader",
   "SELECT paid_gross_minor FROM kalakar_analytics.metric_order_daily "
   "WHERE occurred_date = '2026-10-12'", "600000")
eq("M03 return rate by delivery cohort: one of two delivered orders came back", "reader",
   "SELECT sum(delivered_orders), sum(returned_orders) FROM kalakar_analytics.metric_return_rate "
   "FORMAT TSV", "2\t1")
eq("M04 promise accuracy: one delivery inside its window, one after it", "reader",
   "SELECT toString(delivered_date), accuracy_bp FROM kalakar_analytics.metric_promise_accuracy_daily "
   "ORDER BY delivered_date FORMAT TSV", "2026-10-19\t10000\n2026-10-22\t0")
eq("M05 order to dispatch: the last piece decides — 2 days and 1 day", "reader",
   "SELECT dispatched_orders, mean_days_x100 FROM kalakar_analytics.metric_dispatch_days "
   "FORMAT TSV", "2\t150")
eq("M06 QC failure by craft and artisan", "reader",
   "SELECT craft_id, artisan_id, inspections, failure_rate_bp FROM kalakar_analytics.metric_qc_failure "
   "ORDER BY craft_id FORMAT TSV", "craft_C1\tartisan_A1\t2\t5000\ncraft_C2\tartisan_A2\t1\t0")
eq("M07 stock posture against D-26, the latest version of each piece", "reader",
   "SELECT posture, listed, share_bp, target_lower_bp, target_upper_bp "
   "FROM kalakar_analytics.metric_stock_posture ORDER BY posture FORMAT TSV",
   "hub_held\t1\t2500\t2500\t3000\nvillage_held\t3\t7500\t5000\t5500")
eq("M08 an older version of a piece does not overwrite a newer one", "reader",
   "SELECT state FROM kalakar_analytics.piece_state FINAL WHERE piece_id = 'piece_P4'", "listed")
eq("M09 notification delivery rate by category and channel", "reader",
   "SELECT category, channel, sent, failed, delivery_rate_bp "
   "FROM kalakar_analytics.metric_notification_delivery FORMAT TSV",
   "order_update\temail\t3\t1\t7500")
eq("M10 tickets: opened, escalated, breached, satisfaction", "reader",
   "SELECT opened, escalated, sla_breached, csat_responses, csat_points "
   "FROM kalakar_analytics.metric_ticket_daily FORMAT TSV", "2\t1\t1\t1\t4")
eq("M11 reliable artisans: evidence shown, verdict withheld until a pass mark exists",
   "reader", "SELECT artisans_with_evidence, isNull(pass_mark_bp), isNull(artisans_reliable) "
   "FROM kalakar_analytics.metric_artisan_reliability FORMAT TSV", "1\t1\t1")
eq("M12 a score over no pieces is no evidence, not zero", "reader",
   "SELECT countIf(pieces_in_window = 0) FROM kalakar_analytics.artisan_reliability FINAL", "1")
eq("M13 every metric names the instant it is current to", "reader",
   "SELECT toString(as_of) FROM kalakar_analytics.metric_order_daily LIMIT 1", at(26))
eq("M14 a metric over three projections is as fresh as the stalest", "reader",
   "SELECT toString(as_of) FROM kalakar_analytics.metric_dispatch_days LIMIT 1", at(12))

# The night job: a photograph of the day, from the latest states.
def night(day):
    return run("app", "INSERT INTO kalakar_analytics.stock_posture_daily SELECT "
               f"toDate('{day}'), posture, listed_pieces, now() "
               "FROM kalakar_analytics.stock_posture_now")
def photo(day):
    return ("SELECT posture, listed_pieces FROM kalakar_analytics.stock_posture_daily FINAL "
            f"WHERE snapshot_date = '{day}' ORDER BY posture FORMAT TSV")
night("2026-10-25"); time.sleep(1.1); night("2026-10-26"); time.sleep(1.1); night("2026-10-26")
eq("M15 the night job run twice for one day is one photograph, not two", "reader",
   photo("2026-10-26"), "hub_held\t1\nvillage_held\t3")
land("piece_state", [piece("piece_P5", 3, "artisan_A1", "craft_C1", "sold", "with_artisan")])
time.sleep(1.1); night("2026-10-26")
eq("M16 rerun after a sale, the day's photograph is the newer one", "reader",
   photo("2026-10-26"), "hub_held\t1\nvillage_held\t2")
eq("M17 and an earlier day's photograph is history, unchanged", "reader",
   photo("2026-10-25"), "hub_held\t1\nvillage_held\t3")
eq("M18 margin by craft: shop price less payout, over pieces delivered and kept", "reader",
   "SELECT craft_id, pieces, margin_minor FROM kalakar_analytics.metric_margin_by_craft "
   "ORDER BY craft_id FORMAT TSV", "craft_C1\t2\t179000")
eq("M19 the corporate pipeline: distinct quotes and orders at each stage", "reader",
   "SELECT stage, reached FROM kalakar_analytics.metric_corporate_pipeline "
   "WHERE occurred_date = '2026-10-12' ORDER BY stage FORMAT TSV",
   "QuoteRequested\t2\nQuoteApproved\t1\nCorporateOrderConfirmed\t1")
eq("M20 supply stockouts: items below their reorder point, and lots expired", "reader",
   "SELECT items_below_reorder_point, lots_expired FROM "
   "kalakar_analytics.metric_supply_stockouts FORMAT TSV", "2\t1")

# =================================================== U · who may do what
no("U01 the ingest credential cannot drop a table", "app",
   "DROP TABLE kalakar_analytics_landing.order_event", 392, "DDL queries are prohibited")
no("U02 nor delete facts by mutation", "app",
   "ALTER TABLE kalakar_analytics.order_event DELETE WHERE 1", 392, "DDL queries are prohibited")
no("U03 nor add a column", "app",
   "ALTER TABLE kalakar_analytics_landing.order_event ADD COLUMN buyer_pid String", 392,
   "DDL queries are prohibited")
no("U04 nor create a table", "app",
   "CREATE TABLE kalakar_analytics.x (a UInt8) ENGINE = Memory", 392, "DDL queries are prohibited")
no("U05 the dashboard credential cannot write", "reader",
   "INSERT INTO kalakar_analytics.metric_release (release_id) VALUES ('x')", 164, "readonly")
no("U06 nor see the landing tables", "reader",
   "SELECT count() FROM kalakar_analytics_landing.order_event", 291, "Access denied")
no("U07 nor change a setting", "reader", "SET readonly = 0", 164, "readonly")
no("U08 nor drop anything", "reader", "DROP TABLE kalakar_analytics.order_event", 164, "readonly")
views = val("migrator", "SELECT name FROM system.tables WHERE database = 'kalakar_analytics' "
                        "AND engine = 'View' ORDER BY name").split("\n")
bad = [v for v in views if not run("reader", f"SELECT * FROM kalakar_analytics.{v} LIMIT 1")[0]]
rec(f"U09 the dashboard credential reads all {len(views)} metric views", not bad, ",".join(bad))
no("U10 the ingest credential is not the migrator", "app",
   "TRUNCATE TABLE kalakar_analytics.order_event", 392, "DDL queries are prohibited")

# ====================== F · the floor: what 18.16 does not refuse, observed
ok, _, _ = run("app", "INSERT INTO kalakar_analytics.order_event (event_id, event_type, order_id, "
               "occurred_at, occurred_date, ingested_at) VALUES "
               f"('{uid(90)}', 'OrderPaid', 'order_F', now(), today(), now())")
rec("F01 18.16 lets the ingest credential write a fact directly (production: no grant)", ok)
ok, _, _ = run("app", "SET input_format_skip_unknown_fields = 1")
rec("F02 18.16 lets it ask for unknown fields to be dropped (production: a settings constraint)", ok)
land("order_event", [{"event_id": uid(91), "event_type": "OrderPaid",
                      "occurred_at": at(12), "is_synthetic": 0}])
eq("F03 18.16 fills an omitted field with its default (production: a CHECK)", "reader",
   f"SELECT order_id = '' FROM kalakar_analytics.order_event WHERE event_id = toUUID('{uid(91)}')",
   "1")

# A block is pushed to its views one after another, and is not undone in the
# first when the second fails. Shown in a scratch database, then dropped.
for q in ["CREATE DATABASE kalakar_analytics_f04",
          "CREATE TABLE kalakar_analytics_f04.l (v String) ENGINE = Null",
          "CREATE TABLE kalakar_analytics_f04.a (v String) ENGINE = MergeTree ORDER BY v",
          "CREATE TABLE kalakar_analytics_f04.b (n UInt8) ENGINE = MergeTree ORDER BY n",
          "CREATE MATERIALIZED VIEW kalakar_analytics_f04.a_load TO kalakar_analytics_f04.a "
          "AS SELECT v FROM kalakar_analytics_f04.l",
          "CREATE MATERIALIZED VIEW kalakar_analytics_f04.b_load TO kalakar_analytics_f04.b "
          "AS SELECT toUInt8(v) AS n FROM kalakar_analytics_f04.l"]:
    run("migrator", q)
ok, _, err = run("migrator", "INSERT INTO kalakar_analytics_f04.l VALUES ('x')")
rec("F04 18.16 keeps a block in the first view when the second refuses it "
    "(production: the same; retries are safe by construction)",
    not ok and err is not None and err[0] == 6 and "while pushing to view" in err[1]
    and val("migrator", "SELECT count() FROM kalakar_analytics_f04.a") == "1"
    and val("migrator", "SELECT count() FROM kalakar_analytics_f04.b") == "0", f"{err}")
run("migrator", "DROP DATABASE kalakar_analytics_f04")

# ========================================================== G · the gates
PRIV = r"(^|_)(token|bidx|phone|mobile|email|address|ip|ip_address|user_agent|user_id|actor|principal|buyer_id|customer_id|name)(_|$)"
AVAIL = r"(^|_)(available|availability)(_|$)"
def gate(name, got, expected):
    rec(name, got == expected, f"got {got!r}, expected {expected!r}")
def gate_privacy(dbs):
    q = (f"SELECT concat(database, '.', table, '.', name) FROM system.columns "
         f"WHERE database IN ({dbs}) AND match(name, '{PRIV}') AND NOT endsWith(name, '_pid') "
         f"AND NOT (table = 'metric_release' AND name = 'source') ORDER BY 1")
    return val("migrator", q)
def gate_avail(dbs):
    return val("migrator", f"SELECT concat(table, '.', name) FROM system.columns WHERE database IN ({dbs}) "
               f"AND match(name, '{AVAIL}') AND NOT endsWith(name, '_confidence') ORDER BY 1")
def gate_period(dbs):
    # A table that sums or counts: a summing engine, or an aggregating one that
    # holds a count, sum or uniq state. A maximum is not a running total.
    return val("migrator", f"SELECT name FROM system.tables WHERE database IN ({dbs}) "
               f"AND (engine = 'SummingMergeTree' OR (engine = 'AggregatingMergeTree' "
               f"AND (database, name) IN (SELECT database, table FROM system.columns "
               f"WHERE match(type, 'AggregateFunction\\\\((count|sum|uniq)')))) "
               f"AND NOT match(sorting_key, '_date') ORDER BY 1")
def gate_pid(dbs):
    return val("migrator", f"SELECT table FROM system.columns WHERE database IN ({dbs}) "
               f"GROUP BY table HAVING countIf(endsWith(name, '_pid')) > 0 "
               f"AND countIf(endsWith(name, '_id')) > 0 ORDER BY 1")
def gate_fresh(dbs):
    return val("migrator", f"SELECT table FROM system.columns WHERE database IN ({dbs}) "
               f"AND startsWith(table, 'metric_') AND table != 'metric_release' GROUP BY table "
               f"HAVING countIf(name IN ('as_of', 'loaded_at')) < 2 ORDER BY 1")
REAL = "'kalakar_analytics', 'kalakar_analytics_landing'"
PLANT = "'kalakar_analytics_plant'"
gate("G01 privacy gate: no token, index, contact point or principal column",
     gate_privacy(REAL), "")
gate("G02 availability gate: nothing named like a live count",
     gate_avail(REAL), "")
gate("G03 period gate: every aggregate is keyed by a day",
     gate_period(REAL), "")
gate("G04 pseudonym gate: no table holds a _pid beside an _id",
     gate_pid(REAL), "")
gate("G05 freshness gate: every metric view carries as_of and loaded_at",
     gate_fresh(REAL), "")
eq("G06 every landing table stores nothing and carries is_synthetic", "migrator",
   "SELECT (SELECT count() FROM system.tables WHERE database = 'kalakar_analytics_landing' "
   "AND engine != 'Null') + (SELECT count() FROM system.tables "
   "WHERE database = 'kalakar_analytics_landing' AND name NOT IN (SELECT table "
   "FROM system.columns WHERE database = 'kalakar_analytics_landing' "
   "AND name = 'is_synthetic')) + (SELECT count() = 0 FROM system.tables "
   "WHERE database = 'kalakar_analytics_landing')", "0")
mvs = val("migrator", "SELECT name, create_table_query FROM system.tables WHERE database = "
                      "'kalakar_analytics' AND engine = 'MaterializedView' AND endsWith(name, '_load') "
                      "FORMAT JSONEachRow").split("\n")
unfiltered = [json.loads(m)["name"] for m in mvs if "is_synthetic = 0" not in json.loads(m)["create_table_query"]]
rec(f"G07 all {len(mvs)} loading views drop synthetic rows", not unfiltered, ",".join(unfiltered))
facts = val("migrator", "SELECT name FROM system.tables WHERE database = 'kalakar_analytics' "
                        "AND engine LIKE '%MergeTree' AND name NOT IN ('metric_release', "
                        "'projection_watermark', 'stock_posture_daily') ORDER BY name").split("\n")
fed = [json.loads(m)["create_table_query"] for m in mvs]
orphans = [f for f in facts if not any(f"TO kalakar_analytics.{f} " in q for q in fed)]
rec(f"G08 all {len(facts)} fact tables are written only through a loading view", not orphans,
    ",".join(orphans))
# Each gate is shown a planted offender and must name it (DM-10's lesson).
run("migrator", "CREATE DATABASE kalakar_analytics_plant")
run("migrator", "CREATE TABLE kalakar_analytics_plant.p (order_id String, buyer_email String, "
                "available_count UInt32, unavailable_reason String, buyer_pid String) "
                "ENGINE = Memory")
run("migrator", "CREATE TABLE kalakar_analytics_plant.s (posture String, n UInt64) "
                "ENGINE = SummingMergeTree(n) ORDER BY posture")
run("migrator", "CREATE TABLE kalakar_analytics_plant.a (posture String, n "
                "AggregateFunction(count, UInt8)) ENGINE = AggregatingMergeTree ORDER BY posture")
run("migrator", "CREATE VIEW kalakar_analytics_plant.metric_bare AS SELECT 1 AS value")
gate("G09 the privacy gate names a planted buyer_email",
     gate_privacy(PLANT), "kalakar_analytics_plant.p.buyer_email")
gate("G10 the availability gate names available_count and not unavailable_reason",
     gate_avail(PLANT), "p.available_count")
gate("G11 the period gate names two counts keyed by posture alone",
     gate_period(PLANT), "a\ns")
gate("G12 the pseudonym gate names a buyer_pid beside an order_id",
     gate_pid(PLANT), "p")
gate("G13 the freshness gate names a metric with no as_of",
     gate_fresh(PLANT), "metric_bare")
run("migrator", "DROP DATABASE kalakar_analytics_plant")

# ============================== C · revision 1.1: the commission topic (DM-18 §12)
# Each of these fails against v1.0's schema, which had no commission projection.
def comm(n, etype, cid, day, **kw):
    r = {"event_id": uid(n), "event_type": etype, "commission_id": cid,
         "unit_count": None, "agreed_date": None, "occurred_at": at(day),
         "is_synthetic": 0}
    r.update(kw)
    return r
ok, _, err = land("commission_event", [
    comm(501, "CommissionAccepted", "comm_X1", 12, unit_count=2, agreed_date="2026-10-30"),
    comm(502, "CommissionAccepted", "comm_X2", 12, unit_count=1, agreed_date="2026-10-20"),
    comm(503, "CommissionDateRevised", "comm_X2", 18, agreed_date="2026-10-25"),
    comm(504, "CommissionCompleted", "comm_X2", 24, agreed_date="2026-10-25"),
    comm(505, "CommissionAccepted", "comm_X3", 12, unit_count=3, agreed_date="2026-10-22"),
    comm(506, "CommissionCompleted", "comm_X3", 21, agreed_date="2026-10-22"),
    comm(507, "CommissionAccepted", "comm_X4", 13, unit_count=1, agreed_date="2026-10-28"),
    comm(508, "CommissionClosed", "comm_X4", 15),
    comm(509, "CommissionRequested", "comm_X5", 14),
    comm(510, "CommissionQuoted", "comm_X5", 14)])
rec("C01 the ingest credential lands ten commission events", ok, f"{err}")
no("C02 a commission event the projection does not know is refused", "app",
   "INSERT INTO kalakar_analytics_landing.commission_event FORMAT JSONEachRow", 49,
   "Unknown element 'CommissionPaused'",
   json.dumps(comm(511, "CommissionPaused", "comm_X1", 16)))
no("C03 the buyer's brief has no field to arrive in", "app",
   "INSERT INTO kalakar_analytics_landing.commission_event FORMAT JSONEachRow", 117,
   "Unknown field found while parsing JSONEachRow format: brief_token",
   json.dumps({**comm(512, "CommissionRequested", "comm_X6", 16), "brief_token": "tok_x"}))
land("commission_event", [comm(513, "CommissionAccepted", "comm_S1", 16, unit_count=5,
                               agreed_date="2026-10-30", is_synthetic=1)])
eq("C04 a synthetic commission never reaches the facts", "reader",
   "SELECT count() FROM kalakar_analytics.commission_event FINAL "
   "WHERE commission_id = 'comm_S1'", "0")
eq("C05 made-to-order is the units accepted and not yet completed or closed", "reader",
   "SELECT posture, listed_pieces FROM kalakar_analytics.stock_posture_now "
   "ORDER BY posture FORMAT TSV", "hub_held\t1\nmade_to_order\t2\nvillage_held\t2")
eq("C06 stock posture now has its third share, against D-26's approximate fifth", "reader",
   "SELECT posture, listed, share_bp FROM kalakar_analytics.metric_stock_posture "
   "ORDER BY posture FORMAT TSV",
   "hub_held\t1\t2000\nmade_to_order\t2\t4000\nvillage_held\t2\t4000")
eq("C07 made-to-order promise: scored against the date agreed at acceptance", "reader",
   "SELECT toString(completed_date), completed, by_first_agreed, by_last_agreed, revised "
   "FROM kalakar_analytics.metric_commission_promise ORDER BY completed_date FORMAT TSV",
   "2026-10-21\t1\t1\t1\t0\n2026-10-24\t1\t0\t1\t1")
eq("C08 and it says how recently it heard, the canary included", "reader",
   "SELECT toString(as_of) FROM kalakar_analytics.metric_commission_promise LIMIT 1",
   at(24))

# ============== T · revision 1.2: TicketClosed (DM-16 1.1, amendment 37)
def tk(n, etype, tid, day, hhmm="06:30:00", **kw):
    r = {"event_id": uid(n), "event_type": etype, "ticket_id": tid, "sla_class": None,
         "csat_score": None, "close_reason": None, "occurred_at": at(day, hhmm),
         "is_synthetic": 0}
    r.update(kw)
    return r
ok, _, err = land("ticket_event", [
    tk(600, "TicketOpened", "ticket_K1", 20, "04:30:00", sla_class="standard"),
    tk(601, "TicketClosed", "ticket_K1", 20, "06:30:00", close_reason="SUPPORT.RESOLVED"),
    tk(602, "TicketOpened", "ticket_K2", 20, "05:30:00", sla_class="standard"),
    tk(603, "TicketClosed", "ticket_K2", 20, "06:00:00", close_reason="SUPPORT.RESOLVED"),
    tk(604, "TicketOpened", "ticket_K3", 19, "06:30:00", sla_class="grievance"),
    tk(605, "TicketClosed", "ticket_K3", 20, "06:30:00", close_reason="SUPPORT.NO_RESPONSE"),
    tk(606, "TicketClosed", "ticket_K4", 20, "06:30:00", close_reason="SUPPORT.SELF_SERVED"),
    tk(607, "TicketClosed", "ticket_K5", 20, "06:30:00", close_reason="SUPPORT.DUPLICATE")])
rec("T01 a closure lands with its reason, the five DM-16 publishes", ok, f"{err}")
land("ticket_event", [tk(601, "TicketClosed", "ticket_K1", 20, "06:30:00",
                         close_reason="SUPPORT.RESOLVED")])
no("T02 a reason DM-16 does not close with is refused by name", "app",
   "INSERT INTO kalakar_analytics_landing.ticket_event FORMAT JSONEachRow", 49,
   "Unknown element 'SUPPORT.ESCALATED'",
   json.dumps(tk(608, "TicketClosed", "ticket_K6", 20, close_reason="SUPPORT.ESCALATED")))
land("ticket_event", [tk(609, "TicketClosed", "ticket_S1", 20, is_synthetic=1,
                         close_reason="SUPPORT.RESOLVED")])
eq("T03 a synthetic closure never reaches the facts", "reader",
   "SELECT count() FROM kalakar_analytics.ticket_event FINAL WHERE ticket_id = 'ticket_S1'", "0")
eq("T04 closures by reason; a redelivered closure counted once", "reader",
   "SELECT closed, closed_resolved, closed_no_response, closed_duplicate, closed_self_service "
   "FROM kalakar_analytics.metric_ticket_daily WHERE occurred_date = '2026-10-20' FORMAT TSV",
   "5\t2\t1\t1\t1")
eq("T05 resolved share: two resolved of three a person answered or did not", "reader",
   "SELECT resolved_share_bp FROM kalakar_analytics.metric_ticket_daily "
   "WHERE occurred_date = '2026-10-20'", "6666")
eq("T06 a day with no such closure has no share, not zero", "reader",
   "SELECT isNull(resolved_share_bp) FROM kalakar_analytics.metric_ticket_daily "
   "WHERE occurred_date = '2026-10-12'", "1")
eq("T07 time to close: 30 and 120 minutes resolved, a day unanswered", "reader",
   "SELECT toString(closed_date), close_reason, tickets_timed, median_minutes, p90_minutes "
   "FROM kalakar_analytics.metric_ticket_time_to_close ORDER BY close_reason FORMAT TSV",
   "2026-10-20\tSUPPORT.RESOLVED\t2\t75\t111\n2026-10-20\tSUPPORT.NO_RESPONSE\t1\t1440\t1440")
eq("T08 a closure with no opening held is counted, never timed", "reader",
   "SELECT countIf(close_reason IN ('SUPPORT.SELF_SERVED', 'SUPPORT.DUPLICATE')) "
   "FROM kalakar_analytics.metric_ticket_time_to_close", "0")
eq("T09 and it says how recently it heard", "reader",
   "SELECT toString(as_of) FROM kalakar_analytics.metric_ticket_time_to_close LIMIT 1", at(20))
eq("T10 the four events revision 1.1 measured are measured as before", "reader",
   "SELECT opened, escalated, sla_breached, csat_responses, csat_points "
   "FROM kalakar_analytics.metric_ticket_daily WHERE occurred_date = '2026-10-12' FORMAT TSV",
   "2\t1\t1\t1\t4")

# ===================================================== Z · the checker fails
saved = list(results)
results.clear()
no("z1", "app", "DROP TABLE kalakar_analytics_landing.order_event", 164, "readonly")  # wrong code
no("z2", "app", "DROP TABLE kalakar_analytics_landing.order_event", 392, "Access denied")  # wrong text
no("z3", "reader", "SELECT 1", 164, "readonly")  # accepted
eq("z4", "reader", "SELECT 2", "1")
z = list(results)
results[:] = saved
rec("Z01 every wrong expectation shown to the checker is reported as a failure",
    len(z) == 4 and not any(ok for _, ok, _ in z), str([d for _, _, d in z]))

for name, ok, detail in results:
    if not ok:
        print("FAIL", name, "::", detail)
print(f"analytics: {sum(ok for _, ok, _ in results)} passed, "
      f"{sum(not ok for _, ok, _ in results)} failed, {len(results)} total")
sys.exit(0 if all(ok for _, ok, _ in results) else 1)
