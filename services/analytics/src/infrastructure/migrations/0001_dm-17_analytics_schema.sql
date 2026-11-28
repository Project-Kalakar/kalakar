-- ============================================================================
-- DM-17 · SVC-16 Analytics & Reporting · ClickHouse · revision 1.2, November 2026
-- Executed against ClickHouse 18.16.1 (Ubuntu archive, noble) — a 2018 server
-- and therefore a floor, not a proof against the server production runs.
-- Run as the migrator (kalakar_analytics_migrator) with clickhouse-client
-- --multiquery, on a server whose timezone is UTC. Users and profiles:
-- DM-17_analytics_users.xml.
--
-- Two databases. _landing holds Null-engine tables: the only thing the ingest
-- credential can write, and they store nothing. Materialized views move each
-- landed row into kalakar_analytics, dropping synthetic rows on the way (DM-00
-- §20), and keep the projection's watermark. Dashboards read kalakar_analytics
-- with a read-only credential that cannot see the landing tables at all.
-- ============================================================================
CREATE DATABASE kalakar_analytics_landing;
CREATE DATABASE kalakar_analytics;

-- ------------------------------------------------------------- freshness ----
-- Every landed event, synthetic included, moves its projection's watermark:
-- the hourly canary is what keeps freshness honest at three in the morning.
CREATE TABLE kalakar_analytics.projection_watermark (
  projection String,
  current_to AggregateFunction(max, DateTime('UTC')),  -- newest event time held
  loaded_at  AggregateFunction(max, DateTime('UTC'))   -- when a block last landed
) ENGINE = AggregatingMergeTree ORDER BY projection;

-- A late block of older events can never move either maximum backwards.
CREATE VIEW kalakar_analytics.watermark AS
SELECT projection, maxMerge(current_to) AS current_to,
       maxMerge(loaded_at) AS loaded_at
  FROM kalakar_analytics.projection_watermark GROUP BY projection;

-- ------------------------------------------------------- order events ----
CREATE TABLE kalakar_analytics_landing.order_event (
  event_id          UUID,
  event_type        Enum8('OrderPlaced' = 1, 'OrderPaid' = 2, 'OrderCancelled' = 3,
                          'OrderDelivered' = 4, 'ReturnRequested' = 5,
                          'ReturnReceived' = 6),
  order_id          String,             -- order_ display ID (DM-12)
  shipment_id       Nullable(String),   -- OrderDelivered: shipment_ display ID
  occurred_at       DateTime('UTC'),
  is_synthetic      UInt8,
  gross_minor       Nullable(Int64),    -- OrderPlaced · OrderPaid: the order total
  currency_code     Nullable(FixedString(3)),
  promised_earliest Nullable(Date),     -- OrderPlaced: promise revision 1
  promised_latest   Nullable(Date),
  return_accepted   Nullable(UInt8)     -- ReturnReceived: the inspection outcome
) ENGINE = Null;

CREATE TABLE kalakar_analytics.order_event (
  event_id          UUID,
  event_type        Enum8('OrderPlaced' = 1, 'OrderPaid' = 2, 'OrderCancelled' = 3,
                          'OrderDelivered' = 4, 'ReturnRequested' = 5,
                          'ReturnReceived' = 6),
  order_id          String,
  shipment_id       Nullable(String),
  occurred_at       DateTime('UTC'),
  occurred_date     Date,               -- the IST day (DM-00 §07)
  gross_minor       Nullable(Int64),
  currency_code     Nullable(FixedString(3)),
  promised_earliest Nullable(Date),
  promised_latest   Nullable(Date),
  return_accepted   Nullable(UInt8),
  ingested_at       DateTime('UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
  PARTITION BY toYYYYMM(occurred_date) ORDER BY (occurred_date, event_id);

CREATE MATERIALIZED VIEW kalakar_analytics.order_event_load
  TO kalakar_analytics.order_event AS
  SELECT event_id, event_type, order_id, shipment_id, occurred_at,
         toDate(occurred_at, 'Asia/Kolkata') AS occurred_date, gross_minor,
         currency_code, promised_earliest, promised_latest, return_accepted,
         now() AS ingested_at
    FROM kalakar_analytics_landing.order_event WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.order_event_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'order_event' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.order_event;

-- One row per allocation in OrderPlaced: the pieces an order became (DM-12 §05).
CREATE TABLE kalakar_analytics_landing.order_allocation (
  event_id     UUID,
  order_id     String,
  piece_id     String,                  -- piece_ display ID
  occurred_at  DateTime('UTC'),
  is_synthetic UInt8
) ENGINE = Null;

CREATE TABLE kalakar_analytics.order_allocation (
  event_id     UUID,
  order_id     String,
  piece_id     String,
  occurred_date Date,
  ingested_at  DateTime('UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
  PARTITION BY toYYYYMM(occurred_date) ORDER BY (occurred_date, order_id, piece_id);

CREATE MATERIALIZED VIEW kalakar_analytics.order_allocation_load
  TO kalakar_analytics.order_allocation AS
  SELECT event_id, order_id, piece_id,
         toDate(occurred_at, 'Asia/Kolkata') AS occurred_date,
         now() AS ingested_at
    FROM kalakar_analytics_landing.order_allocation WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.order_allocation_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'order_allocation' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.order_allocation;

-- -------------------------------------------------- commission events ----
-- ENG-06's six (DM-18 §12), keyed by the commission's comm_ display ID: how
-- many units each commission is making, and the dates it was promised for.
-- No buyer, no brief, no maker's payout -- none is on the topic, and no metric
-- needs one.
CREATE TABLE kalakar_analytics_landing.commission_event (
  event_id      UUID,
  event_type    Enum8('CommissionRequested' = 1, 'CommissionQuoted' = 2,
                      'CommissionAccepted' = 3, 'CommissionDateRevised' = 4,
                      'CommissionCompleted' = 5, 'CommissionClosed' = 6),
  commission_id String,             -- comm_ display ID (DM-18)
  unit_count    Nullable(UInt16),   -- Accepted: the pieces it will become
  agreed_date   Nullable(Date),     -- Accepted, DateRevised: the date agreed,
                                    -- Completed: the date that had been agreed
  occurred_at   DateTime('UTC'),
  is_synthetic  UInt8
) ENGINE = Null;

CREATE TABLE kalakar_analytics.commission_event (
  event_id      UUID,
  event_type    Enum8('CommissionRequested' = 1, 'CommissionQuoted' = 2,
                      'CommissionAccepted' = 3, 'CommissionDateRevised' = 4,
                      'CommissionCompleted' = 5, 'CommissionClosed' = 6),
  commission_id String,
  unit_count    Nullable(UInt16),
  agreed_date   Nullable(Date),
  occurred_at   DateTime('UTC'),
  occurred_date Date,
  ingested_at   DateTime('UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
  PARTITION BY toYYYYMM(occurred_date) ORDER BY (occurred_date, event_id);

CREATE MATERIALIZED VIEW kalakar_analytics.commission_event_load
  TO kalakar_analytics.commission_event AS
  SELECT event_id, event_type, commission_id, unit_count, agreed_date,
         occurred_at, toDate(occurred_at, 'Asia/Kolkata') AS occurred_date,
         now() AS ingested_at
    FROM kalakar_analytics_landing.commission_event WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.commission_event_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'commission_event' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.commission_event;

-- ------------------------------------------------------------ pieces ----
-- The latest of each piece, from its own topic: who made it, what craft,
-- where it is and in what state. Replaced by the aggregate's version.
CREATE TABLE kalakar_analytics_landing.piece_state (
  event_id            UUID,
  piece_id            String,
  aggregate_version   UInt32,
  artisan_id          String,           -- artisan_ display ID: a maker, not a buyer
  craft_id            String,
  cluster_id          String,
  state               Enum8('draft' = 1, 'documented' = 2, 'listed' = 3,
                            'reserved' = 4, 'sold' = 5, 'in_fulfilment' = 6,
                            'dispatched' = 7, 'delivered' = 8, 'retired' = 9,
                            'rejected' = 10, 'written_off' = 11, 'returned' = 12),
  location            Enum8('with_artisan' = 1, 'in_transit_inbound' = 2,
                            'at_hub' = 3, 'with_courier' = 4, 'with_customer' = 5,
                            'in_transit_return' = 6, 'unknown' = 7),
  agreed_payout_minor Int64,
  shop_price_minor    Int64,
  occurred_at         DateTime('UTC'),
  is_synthetic        UInt8
) ENGINE = Null;

CREATE TABLE kalakar_analytics.piece_state (
  piece_id            String,
  aggregate_version   UInt32,
  artisan_id          String,
  craft_id            String,
  cluster_id          String,
  state               Enum8('draft' = 1, 'documented' = 2, 'listed' = 3,
                            'reserved' = 4, 'sold' = 5, 'in_fulfilment' = 6,
                            'dispatched' = 7, 'delivered' = 8, 'retired' = 9,
                            'rejected' = 10, 'written_off' = 11, 'returned' = 12),
  location            Enum8('with_artisan' = 1, 'in_transit_inbound' = 2,
                            'at_hub' = 3, 'with_courier' = 4, 'with_customer' = 5,
                            'in_transit_return' = 6, 'unknown' = 7),
  agreed_payout_minor Int64,
  shop_price_minor    Int64,
  occurred_at         DateTime('UTC')
) ENGINE = ReplacingMergeTree(aggregate_version) ORDER BY piece_id;

CREATE MATERIALIZED VIEW kalakar_analytics.piece_state_load
  TO kalakar_analytics.piece_state AS
  SELECT piece_id, aggregate_version, artisan_id, craft_id, cluster_id, state,
         location, agreed_payout_minor, shop_price_minor, occurred_at
    FROM kalakar_analytics_landing.piece_state WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.piece_state_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'piece_state' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.piece_state;

-- A daily photograph of stock posture, written by the night job from the
-- latest states. A count of what was listed on a day that has ended -- history,
-- not a live "N available" (DM-00 §12 rule 2; §13 of this document). Replaced
-- by its computation time: the job run twice for one day is one photograph.
CREATE TABLE kalakar_analytics.stock_posture_daily (
  snapshot_date Date,
  posture       Enum8('hub_held' = 1, 'village_held' = 2, 'made_to_order' = 3),
  listed_pieces UInt64,
  computed_at   DateTime('UTC')
) ENGINE = ReplacingMergeTree(computed_at) ORDER BY (snapshot_date, posture);

-- Hub-held is a listed piece at the hub; village-held a listed piece with its
-- maker. Made-to-order is a unit a commission has committed to and not yet
-- finished: accepted, neither completed nor closed (DM-18 §12). Its piece is
-- in draft until then, so no unit is counted twice. A posture with nothing in
-- it has no row, as the other two have none (18.16 groups a constant key over
-- no rows into one row of zero; HAVING removes it).
CREATE VIEW kalakar_analytics.stock_posture_now AS
SELECT posture, listed_pieces FROM (
  SELECT multiIf(location = 'at_hub', 'hub_held', 'village_held') AS posture,
         count() AS listed_pieces
    FROM kalakar_analytics.piece_state FINAL
   WHERE state = 'listed' AND location IN ('at_hub', 'with_artisan')
   GROUP BY posture
  UNION ALL
  SELECT 'made_to_order' AS posture, sum(ifNull(units, 0)) AS listed_pieces
    FROM (SELECT commission_id,
                 anyIf(unit_count, event_type = 'CommissionAccepted') AS units
            FROM kalakar_analytics.commission_event FINAL
           GROUP BY commission_id
          HAVING countIf(event_type = 'CommissionAccepted') > 0
             AND countIf(event_type IN ('CommissionCompleted',
                                        'CommissionClosed')) = 0)
   GROUP BY posture HAVING listed_pieces > 0);

-- -------------------------------------------------------- hub events ----
CREATE TABLE kalakar_analytics_landing.hub_event (
  event_id     UUID,
  event_type   Enum8('ItemReceived' = 1, 'QCPassed' = 2, 'QCFailed' = 3,
                     'ItemPacked' = 4, 'ItemDispatched' = 5, 'DamageRecorded' = 6),
  piece_id     String,
  verdict      Nullable(Enum8('passed' = 1, 'failed_minor' = 2, 'failed_major' = 3)),
  reason_code  Nullable(String),
  occurred_at  DateTime('UTC'),
  is_synthetic UInt8
) ENGINE = Null;

CREATE TABLE kalakar_analytics.hub_event (
  event_id      UUID,
  event_type    Enum8('ItemReceived' = 1, 'QCPassed' = 2, 'QCFailed' = 3,
                      'ItemPacked' = 4, 'ItemDispatched' = 5, 'DamageRecorded' = 6),
  piece_id      String,
  verdict       Nullable(Enum8('passed' = 1, 'failed_minor' = 2, 'failed_major' = 3)),
  reason_code   Nullable(String),
  occurred_at   DateTime('UTC'),
  occurred_date Date,
  ingested_at   DateTime('UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
  PARTITION BY toYYYYMM(occurred_date) ORDER BY (occurred_date, event_id);

CREATE MATERIALIZED VIEW kalakar_analytics.hub_event_load
  TO kalakar_analytics.hub_event AS
  SELECT event_id, event_type, piece_id, verdict, reason_code, occurred_at,
         toDate(occurred_at, 'Asia/Kolkata') AS occurred_date, now() AS ingested_at
    FROM kalakar_analytics_landing.hub_event WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.hub_event_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'hub_event' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.hub_event;

-- ------------------------------------------------ artisan reliability ----
-- DM-05 §09's composite and the evidence under it. A score over no pieces
-- is "no evidence", never zero and never a judgement.
CREATE TABLE kalakar_analytics_landing.artisan_reliability (
  event_id             UUID,
  artisan_id           String,
  reliability_score_bp Int32,
  pieces_in_window     UInt32,
  occurred_at          DateTime('UTC'),
  is_synthetic         UInt8
) ENGINE = Null;

CREATE TABLE kalakar_analytics.artisan_reliability (
  artisan_id           String,
  reliability_score_bp Int32,
  pieces_in_window     UInt32,
  occurred_at          DateTime('UTC')
) ENGINE = ReplacingMergeTree(occurred_at) ORDER BY artisan_id;

CREATE MATERIALIZED VIEW kalakar_analytics.artisan_reliability_load
  TO kalakar_analytics.artisan_reliability AS
  SELECT artisan_id, reliability_score_bp, pieces_in_window, occurred_at
    FROM kalakar_analytics_landing.artisan_reliability WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.artisan_reliability_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'artisan_reliability' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.artisan_reliability;

-- ------------------------------------------------ notification events ----
-- DM-16 §13: no event names a person, so all three project as they are.
CREATE TABLE kalakar_analytics_landing.notification_event (
  event_id       UUID,
  event_type     Enum8('NotificationQueued' = 1, 'NotificationSent' = 2,
                       'NotificationFailed' = 3),
  notification_id String,
  category       String,
  recipient_kind String,
  channel        Nullable(String),
  occurred_at    DateTime('UTC'),
  is_synthetic   UInt8
) ENGINE = Null;

CREATE TABLE kalakar_analytics.notification_event (
  event_id        UUID,
  event_type      Enum8('NotificationQueued' = 1, 'NotificationSent' = 2,
                        'NotificationFailed' = 3),
  notification_id String,
  category        String,
  recipient_kind  String,
  channel         Nullable(String),
  occurred_at     DateTime('UTC'),
  occurred_date   Date,
  ingested_at     DateTime('UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
  PARTITION BY toYYYYMM(occurred_date) ORDER BY (occurred_date, event_id);

CREATE MATERIALIZED VIEW kalakar_analytics.notification_event_load
  TO kalakar_analytics.notification_event AS
  SELECT event_id, event_type, notification_id, category, recipient_kind, channel,
         occurred_at, toDate(occurred_at, 'Asia/Kolkata') AS occurred_date,
         now() AS ingested_at
    FROM kalakar_analytics_landing.notification_event WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.notification_event_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'notification_event' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.notification_event;

-- ------------------------------------------------------ ticket events ----
CREATE TABLE kalakar_analytics_landing.ticket_event (
  event_id     UUID,
  event_type   Enum8('TicketOpened' = 1, 'TicketEscalated' = 2, 'SlaBreached' = 3,
                     'CsatRecorded' = 4, 'TicketClosed' = 5),   -- rev. 1.2
  ticket_id    String,
  sla_class    Nullable(Enum8('standard' = 1, 'grievance' = 2)),
  csat_score   Nullable(UInt8),
  -- Revision 1.2: DM-16's five close reasons, and nothing else
  close_reason Nullable(Enum8('SUPPORT.RESOLVED' = 1, 'SUPPORT.NO_RESPONSE' = 2,
                               'SUPPORT.DUPLICATE' = 3, 'SUPPORT.SELF_SERVED' = 4,
                               'SUPPORT.ABANDONED' = 5)),
  occurred_at  DateTime('UTC'),
  is_synthetic UInt8
) ENGINE = Null;

CREATE TABLE kalakar_analytics.ticket_event (
  event_id      UUID,
  event_type    Enum8('TicketOpened' = 1, 'TicketEscalated' = 2, 'SlaBreached' = 3,
                      'CsatRecorded' = 4, 'TicketClosed' = 5),  -- rev. 1.2
  ticket_id     String,
  sla_class     Nullable(Enum8('standard' = 1, 'grievance' = 2)),
  csat_score    Nullable(UInt8),
  close_reason  Nullable(Enum8('SUPPORT.RESOLVED' = 1, 'SUPPORT.NO_RESPONSE' = 2,
                               'SUPPORT.DUPLICATE' = 3, 'SUPPORT.SELF_SERVED' = 4,
                               'SUPPORT.ABANDONED' = 5)),
  occurred_at   DateTime('UTC'),
  occurred_date Date,
  ingested_at   DateTime('UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
  PARTITION BY toYYYYMM(occurred_date) ORDER BY (occurred_date, event_id);

CREATE MATERIALIZED VIEW kalakar_analytics.ticket_event_load
  TO kalakar_analytics.ticket_event AS
  SELECT event_id, event_type, ticket_id, sla_class, csat_score, close_reason,
         occurred_at, toDate(occurred_at, 'Asia/Kolkata') AS occurred_date,
         now() AS ingested_at
    FROM kalakar_analytics_landing.ticket_event WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.ticket_event_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'ticket_event' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.ticket_event;

-- --------------------------------------------------- corporate events ----
-- DM-13's seven events, by the aggregate each is keyed by: a quote_ or a
-- corpord_ display ID. Pipeline stages only; no account, contact or amount.
CREATE TABLE kalakar_analytics_landing.corporate_event (
  event_id     UUID,
  event_type   Enum8('QuoteRequested' = 1, 'QuoteApproved' = 2,
                     'CorporateOrderConfirmed' = 3, 'ComponentsCommitted' = 4,
                     'CorporateOrderDelivered' = 5, 'CorporateOrderCancelled' = 6,
                     'ImpactReportGenerated' = 7),
  aggregate_id String,
  occurred_at  DateTime('UTC'),
  is_synthetic UInt8
) ENGINE = Null;

CREATE TABLE kalakar_analytics.corporate_event (
  event_id      UUID,
  event_type    Enum8('QuoteRequested' = 1, 'QuoteApproved' = 2,
                      'CorporateOrderConfirmed' = 3, 'ComponentsCommitted' = 4,
                      'CorporateOrderDelivered' = 5, 'CorporateOrderCancelled' = 6,
                      'ImpactReportGenerated' = 7),
  aggregate_id  String,
  occurred_at   DateTime('UTC'),
  occurred_date Date,
  ingested_at   DateTime('UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
  PARTITION BY toYYYYMM(occurred_date) ORDER BY (occurred_date, event_id);

CREATE MATERIALIZED VIEW kalakar_analytics.corporate_event_load
  TO kalakar_analytics.corporate_event AS
  SELECT event_id, event_type, aggregate_id, occurred_at,
         toDate(occurred_at, 'Asia/Kolkata') AS occurred_date, now() AS ingested_at
    FROM kalakar_analytics_landing.corporate_event WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.corporate_event_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'corporate_event' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.corporate_event;

-- ------------------------------------------------------- stock events ----
-- DM-09's supply stock: a unique piece cannot stock out; a box or a tin can.
CREATE TABLE kalakar_analytics_landing.stock_event (
  event_id       UUID,
  event_type     Enum8('StockReceived' = 1, 'StockIssued' = 2, 'StockAdjusted' = 3,
                       'LotExpired' = 4, 'ReorderPointBreached' = 5),
  supply_item_id String,
  lot_id         Nullable(String),   -- absent on ReorderPointBreached
  occurred_at    DateTime('UTC'),
  is_synthetic   UInt8
) ENGINE = Null;

CREATE TABLE kalakar_analytics.stock_event (
  event_id       UUID,
  event_type     Enum8('StockReceived' = 1, 'StockIssued' = 2, 'StockAdjusted' = 3,
                       'LotExpired' = 4, 'ReorderPointBreached' = 5),
  supply_item_id String,
  lot_id         Nullable(String),
  occurred_at    DateTime('UTC'),
  occurred_date  Date,
  ingested_at    DateTime('UTC')
) ENGINE = ReplacingMergeTree(ingested_at)
  PARTITION BY toYYYYMM(occurred_date) ORDER BY (occurred_date, event_id);

CREATE MATERIALIZED VIEW kalakar_analytics.stock_event_load
  TO kalakar_analytics.stock_event AS
  SELECT event_id, event_type, supply_item_id, lot_id, occurred_at,
         toDate(occurred_at, 'Asia/Kolkata') AS occurred_date, now() AS ingested_at
    FROM kalakar_analytics_landing.stock_event WHERE is_synthetic = 0;

CREATE MATERIALIZED VIEW kalakar_analytics.stock_event_watermark
  TO kalakar_analytics.projection_watermark AS
  SELECT 'stock_event' AS projection, maxState(occurred_at) AS current_to,
         maxState(toDateTime(now(), 'UTC')) AS loaded_at
    FROM kalakar_analytics_landing.stock_event;

-- ------------------------------------------------------ definitions ----
-- Report definitions are authored in the repository and released whole, as
-- DM-15 releases search configuration. A figure no source gives is null, and
-- a metric that needs it shows no number rather than an invented one.
CREATE TABLE kalakar_analytics.metric_release (
  release_id   String,
  released_at  DateTime('UTC'),
  metric       String,
  lower_bp     Nullable(Int32),   -- a target band's floor, in basis points
  upper_bp     Nullable(Int32),
  threshold_bp Nullable(Int32),   -- a pass mark, in basis points
  source       String             -- where the figure comes from, or why it is null
) ENGINE = MergeTree ORDER BY (metric, released_at);

-- Release r1. One statement, a SELECT: 18.16's multi-query client reads a
-- VALUES list only to the end of its first line.
INSERT INTO kalakar_analytics.metric_release
SELECT 'r1', toDateTime('2026-10-01 00:00:00', 'UTC'), metric, lower_bp,
       upper_bp, threshold_bp, source
  FROM (SELECT 'stock_posture.hub_held' AS metric,
               toNullable(toInt32(2500)) AS lower_bp,
               toNullable(toInt32(3000)) AS upper_bp,
               CAST(NULL AS Nullable(Int32)) AS threshold_bp, 'D-26' AS source
        UNION ALL
        SELECT 'stock_posture.village_held', toNullable(toInt32(5000)),
               toNullable(toInt32(5500)), CAST(NULL AS Nullable(Int32)), 'D-26'
        UNION ALL
        SELECT 'stock_posture.made_to_order', CAST(NULL AS Nullable(Int32)),
               CAST(NULL AS Nullable(Int32)), toNullable(toInt32(2000)),
               'D-26, approximately; measured from DM-18 §12'
        UNION ALL
        SELECT 'promise_accuracy', CAST(NULL AS Nullable(Int32)),
               CAST(NULL AS Nullable(Int32)), toNullable(toInt32(9500)),
               'blueprint §20, promise accuracy objective'
        UNION ALL
        SELECT 'artisan_reliable', CAST(NULL AS Nullable(Int32)),
               CAST(NULL AS Nullable(Int32)), CAST(NULL AS Nullable(Int32)),
               'no source gives a pass mark');

-- --------------------------------------------------------------- metrics ----
-- Every metric is a view, and every view carries the instant its slowest
-- source is current to and when that source last loaded: no number is shown
-- without its freshness.
CREATE VIEW kalakar_analytics.metric_order_daily AS
SELECT occurred_date,
       uniqExactIf(order_id, event_type = 'OrderPaid') AS paid_orders,
       sumIf(gross_minor, event_type = 'OrderPaid') AS paid_gross_minor,
       intDiv(sumIf(gross_minor, event_type = 'OrderPaid'),
              greatest(uniqExactIf(order_id, event_type = 'OrderPaid'), 1))
         AS average_order_value_minor,
       uniqExactIf(shipment_id, event_type = 'OrderDelivered') AS delivered_shipments,
       countIf(event_type = 'ReturnReceived' AND return_accepted = 1)
         AS returns_accepted,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'order_event') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'order_event') AS loaded_at
  FROM kalakar_analytics.order_event FINAL
 GROUP BY occurred_date;

-- Return rate by delivery cohort: of the orders first delivered on a day, how
-- many have had a return accepted at inspection. A cohort's rate can still rise
-- while its return window is open; as_of says when it last heard.
CREATE VIEW kalakar_analytics.metric_return_rate AS
SELECT d.delivered_date AS delivered_date,
       count() AS delivered_orders,
       countIf(r.returned = 1) AS returned_orders,
       intDiv(returned_orders * 10000, count()) AS return_rate_bp,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'order_event') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'order_event') AS loaded_at
  FROM (SELECT order_id, min(occurred_date) AS delivered_date
          FROM kalakar_analytics.order_event FINAL
         WHERE event_type = 'OrderDelivered' GROUP BY order_id) AS d
  ANY LEFT JOIN (SELECT order_id, toUInt8(1) AS returned
                   FROM kalakar_analytics.order_event FINAL
                  WHERE event_type = 'ReturnReceived' AND return_accepted = 1
                  GROUP BY order_id) AS r USING order_id
 GROUP BY d.delivered_date;

-- Promise accuracy (blueprint §20): a delivered shipment is a hit when its IST
-- delivery date lies within the window its order was promised.
CREATE VIEW kalakar_analytics.metric_promise_accuracy_daily AS
SELECT d.occurred_date AS delivered_date,
       count() AS delivered_shipments,
       countIf(d.occurred_date >= p.promised_earliest
               AND d.occurred_date <= p.promised_latest) AS within_window,
       intDiv(within_window * 10000, count()) AS accuracy_bp,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'order_event') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'order_event') AS loaded_at
  FROM (SELECT order_id, occurred_date FROM kalakar_analytics.order_event FINAL
         WHERE event_type = 'OrderDelivered') AS d
  ANY LEFT JOIN (SELECT order_id, promised_earliest, promised_latest
                   FROM kalakar_analytics.order_event FINAL
                  WHERE event_type = 'OrderPlaced') AS p USING order_id
 GROUP BY d.occurred_date;

-- Order to dispatch, in IST days: paid, to the last of its pieces handed over.
CREATE VIEW kalakar_analytics.metric_dispatch_days AS
SELECT paid.occurred_date AS paid_date,
       count() AS dispatched_orders,
       intDiv(sum(toUInt32(last_dispatch - paid.occurred_date)) * 100, count())
         AS mean_days_x100,
       (SELECT min(current_to) FROM kalakar_analytics.watermark
         WHERE projection IN ('order_event', 'order_allocation', 'hub_event'))
         AS as_of,
       (SELECT min(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection IN ('order_event', 'order_allocation', 'hub_event'))
         AS loaded_at
  FROM (SELECT order_id, min(occurred_date) AS occurred_date
          FROM kalakar_analytics.order_event FINAL
         WHERE event_type = 'OrderPaid' GROUP BY order_id) AS paid
  ALL INNER JOIN (
        SELECT a.order_id AS order_id, max(h.occurred_date) AS last_dispatch
          FROM (SELECT order_id, piece_id
                  FROM kalakar_analytics.order_allocation FINAL) AS a
          ALL INNER JOIN (SELECT piece_id, occurred_date
                            FROM kalakar_analytics.hub_event FINAL
                           WHERE event_type = 'ItemDispatched') AS h USING piece_id
         GROUP BY a.order_id) AS disp USING order_id
 GROUP BY paid.occurred_date;

-- QC failure rate by craft and artisan (blueprint §10).
CREATE VIEW kalakar_analytics.metric_qc_failure AS
SELECT p.craft_id AS craft_id, p.artisan_id AS artisan_id,
       count() AS inspections,
       countIf(q.event_type = 'QCFailed') AS failures,
       intDiv(failures * 10000, count()) AS failure_rate_bp,
       (SELECT min(current_to) FROM kalakar_analytics.watermark
         WHERE projection IN ('hub_event', 'piece_state')) AS as_of,
       (SELECT min(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection IN ('hub_event', 'piece_state')) AS loaded_at
  FROM (SELECT piece_id, event_type FROM kalakar_analytics.hub_event FINAL
         WHERE event_type IN ('QCPassed', 'QCFailed')) AS q
  ANY INNER JOIN (SELECT piece_id, craft_id, artisan_id
                    FROM kalakar_analytics.piece_state FINAL) AS p USING piece_id
 GROUP BY p.craft_id, p.artisan_id;

-- Actual stock posture against D-26, from the latest states (stock_posture_now).
CREATE VIEW kalakar_analytics.metric_stock_posture AS
SELECT posture, listed, intDiv(listed * 10000, greatest(total, 1)) AS share_bp,
       target.lower_bp AS target_lower_bp, target.upper_bp AS target_upper_bp,
       (SELECT min(current_to) FROM kalakar_analytics.watermark
         WHERE projection IN ('piece_state', 'commission_event')) AS as_of,
       (SELECT min(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection IN ('piece_state', 'commission_event')) AS loaded_at
  FROM (SELECT posture, listed_pieces AS listed,
               (SELECT sum(listed_pieces) FROM kalakar_analytics.stock_posture_now)
                 AS total
          FROM kalakar_analytics.stock_posture_now) AS actual
  ANY LEFT JOIN (SELECT replaceOne(metric, 'stock_posture.', '') AS posture,
                        lower_bp, upper_bp
                   FROM kalakar_analytics.metric_release
                  WHERE metric LIKE 'stock_posture.%') AS target USING posture;

-- Made-to-order's promise: of the commissions completed on an IST day, how many
-- by the date agreed at acceptance, and how many by the date last agreed. The
-- first is the yardstick (decision 18): a revision the buyer accepted is the
-- promise having moved. No source gives a target, so none is released.
CREATE VIEW kalakar_analytics.metric_commission_promise AS
SELECT completed_date,
       count() AS completed,
       countIf(ifNull(completed_date <= first_agreed, 0)) AS by_first_agreed,
       countIf(ifNull(completed_date <= last_agreed, 0)) AS by_last_agreed,
       countIf(revisions > 0) AS revised,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'commission_event') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'commission_event') AS loaded_at
  FROM (SELECT commission_id,
               anyIf(occurred_date, event_type = 'CommissionCompleted')
                 AS completed_date,
               anyIf(agreed_date, event_type = 'CommissionAccepted') AS first_agreed,
               anyIf(agreed_date, event_type = 'CommissionCompleted') AS last_agreed,
               countIf(event_type = 'CommissionDateRevised') AS revisions
          FROM kalakar_analytics.commission_event FINAL
         GROUP BY commission_id
        HAVING countIf(event_type = 'CommissionCompleted') > 0)
 GROUP BY completed_date;

-- Notification delivery by category and channel (DM-16 §13).
CREATE VIEW kalakar_analytics.metric_notification_delivery AS
SELECT category, channel,
       countIf(event_type = 'NotificationSent') AS sent,
       countIf(event_type = 'NotificationFailed') AS failed,
       intDiv(sent * 10000, greatest(sent + failed, 1)) AS delivery_rate_bp,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'notification_event') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'notification_event') AS loaded_at
  FROM kalakar_analytics.notification_event FINAL
 WHERE event_type IN ('NotificationSent', 'NotificationFailed')
 GROUP BY category, channel;

-- Tickets: escalation and breach rates, satisfaction and, since revision 1.2,
-- closures by reason (DM-16 1.1 publishes TicketClosed, amendment 37). The
-- resolved share is resolved over resolved-or-unanswered: a duplicate's work
-- is its twin's, and a conversation that never reached a person is counted
-- apart. Null on a day with neither, never zero.
CREATE VIEW kalakar_analytics.metric_ticket_daily AS
SELECT occurred_date,
       countIf(event_type = 'TicketOpened') AS opened,
       countIf(event_type = 'TicketEscalated') AS escalated,
       countIf(event_type = 'SlaBreached') AS sla_breached,
       countIf(event_type = 'CsatRecorded') AS csat_responses,
       sumIf(csat_score, event_type = 'CsatRecorded') AS csat_points,
       countIf(event_type = 'TicketClosed') AS closed,
       countIf(event_type = 'TicketClosed'
               AND close_reason = 'SUPPORT.RESOLVED') AS closed_resolved,
       countIf(event_type = 'TicketClosed'
               AND close_reason = 'SUPPORT.NO_RESPONSE') AS closed_no_response,
       countIf(event_type = 'TicketClosed'
               AND close_reason = 'SUPPORT.DUPLICATE') AS closed_duplicate,
       countIf(event_type = 'TicketClosed' AND close_reason
               IN ('SUPPORT.SELF_SERVED', 'SUPPORT.ABANDONED')) AS closed_self_service,
       if(closed_resolved + closed_no_response = 0, CAST(NULL AS Nullable(UInt64)),
          intDiv(closed_resolved * 10000,
                 greatest(closed_resolved + closed_no_response, 1)))  -- 18.16 runs both branches
         AS resolved_share_bp,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'ticket_event') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'ticket_event') AS loaded_at
  FROM kalakar_analytics.ticket_event FINAL
 GROUP BY occurred_date;

-- Revision 1.2 · time to close, by the IST day of closing and the reason. A
-- ticket is timed only when both its opening and its closing are held: a
-- conversation that never reached a person has no TicketOpened, and one opened
-- before the projection began cannot be timed honestly. Minutes, whole; the
-- quantiles interpolate and are exact below 18.16's reservoir of 8,192 tickets.
-- Never toString() a Nullable enum here: 18.16 reads a null row's 0 and fails.
CREATE VIEW kalakar_analytics.metric_ticket_time_to_close AS
SELECT toDate(closed_at, 'Asia/Kolkata') AS closed_date, close_reason,
       count() AS tickets_timed,
       quantile(0.5)(minutes_to_close) AS median_minutes,
       quantile(0.9)(minutes_to_close) AS p90_minutes,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'ticket_event') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'ticket_event') AS loaded_at
  FROM (SELECT ticket_id,
               minIf(occurred_at, event_type = 'TicketOpened') AS opened_at,
               maxIf(occurred_at, event_type = 'TicketClosed') AS closed_at,
               anyIf(close_reason, event_type = 'TicketClosed') AS close_reason,
               countIf(event_type = 'TicketOpened') AS openings,
               countIf(event_type = 'TicketClosed') AS closings,
               intDiv(toUInt32(closed_at) - toUInt32(opened_at), 60)
                 AS minutes_to_close
          FROM kalakar_analytics.ticket_event FINAL
         GROUP BY ticket_id)
 WHERE openings > 0 AND closings > 0 AND closed_at >= opened_at
 GROUP BY closed_date, close_reason;

-- Artisans supplying reliably: the number is shown only once a release gives
-- the pass mark; until then the evidence is shown and the verdict is null.
CREATE VIEW kalakar_analytics.metric_artisan_reliability AS
SELECT countIf(pieces_in_window > 0) AS artisans_with_evidence,
       (SELECT any(threshold_bp) FROM kalakar_analytics.metric_release
         WHERE metric = 'artisan_reliable') AS pass_mark_bp,
       if(isNull(pass_mark_bp), NULL,
          countIf(pieces_in_window > 0 AND reliability_score_bp >= pass_mark_bp))
         AS artisans_reliable,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'artisan_reliability') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'artisan_reliability') AS loaded_at
  FROM kalakar_analytics.artisan_reliability FINAL;

-- Margin by craft: shop price less agreed payout, over pieces delivered and
-- kept. Gateway fees and freight are not per craft and are not in it.
CREATE VIEW kalakar_analytics.metric_margin_by_craft AS
SELECT craft_id, count() AS pieces,
       sum(shop_price_minor) AS shop_price_minor,
       sum(agreed_payout_minor) AS payout_minor,
       shop_price_minor - payout_minor AS margin_minor,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'piece_state') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'piece_state') AS loaded_at
  FROM kalakar_analytics.piece_state FINAL
 WHERE state = 'delivered'
 GROUP BY craft_id;

-- The corporate pipeline: distinct quotes and orders reaching each stage, by
-- IST day.
CREATE VIEW kalakar_analytics.metric_corporate_pipeline AS
SELECT occurred_date, event_type AS stage, uniqExact(aggregate_id) AS reached,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'corporate_event') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'corporate_event') AS loaded_at
  FROM kalakar_analytics.corporate_event FINAL
 GROUP BY occurred_date, event_type;

-- Supply stockouts: items that fell below their reorder point, lots expired.
CREATE VIEW kalakar_analytics.metric_supply_stockouts AS
SELECT occurred_date,
       uniqExactIf(supply_item_id, event_type = 'ReorderPointBreached')
         AS items_below_reorder_point,
       countIf(event_type = 'LotExpired') AS lots_expired,
       (SELECT max(current_to) FROM kalakar_analytics.watermark
         WHERE projection = 'stock_event') AS as_of,
       (SELECT max(loaded_at) FROM kalakar_analytics.watermark
         WHERE projection = 'stock_event') AS loaded_at
  FROM kalakar_analytics.stock_event FINAL
 GROUP BY occurred_date;
