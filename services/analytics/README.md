# analytics · SVC-16

**Status: placeholder.** Not built and not deployed in the seed profile (plan §B3 `[–]`).

DM-17's ClickHouse half: the analytics projection. Its schema (`DM-17_analytics_schema.sql`) and tests are copied here in task 0.14; its suite runs only once analytics is built (plan §B8 stage 0). It rebuilds from the event archive in object storage, one IST day at a time (DM-00 §16).

**Built when:** dashboard queries slow the live databases (track 9) (plan §B16).
