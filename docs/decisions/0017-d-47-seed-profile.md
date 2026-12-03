# 0017 · D-47: the seed profile

- **Date:** recorded 3 December 2026 (stage 0, step 10; task 0.66)
- **Decided by:** the founders, in the Seed Build Plan v2 (`kalakar-reference/01_build-plan/`,
  Part A and Part B). This file records it; it decides nothing new.
- **Numbering:** D-47 follows the System Blueprint 1.2's decisions, which end at D-46. The
  Blueprint itself is not changed.

## Decision

Kalakar launches on the **seed profile**: the Blueprint's architecture, with the same services,
engines, databases, schemas, roles, events and boundaries, run as one program on one server
instead of thirty containers on Kubernetes.

| Concern | Blueprint | Seed profile |
|---|---|---|
| Services and engines | One deployment each | Every built module loaded by one program, `hosts/seed`; each keeps its own folder, database, `_app` role and `main.ts` (plan §B1, §B3) |
| Calls between services | gRPC | Typed interfaces in `packages/contracts`, bound in-process by the host |
| Events | Kafka | Each service's outbox, swept about every second by the host's relay, delivered in-process; dedup by `processed_event` (§B7) |
| Event history | Kafka retention, S3 archive | Daily JSONL per topic in object storage, never deleted; services built later replay from it (§B9) |
| Relational store | Managed, per service | One PostgreSQL server, 19 databases in production (20 with `kalakar_campaign`, CI only), each with its three roles (§B4) |
| Document store | Managed | MongoDB, four databases. On Atlas, not on our server (decision 0004) |
| Search | OpenSearch | A text index behind the search contract (§B3) |
| Payouts out | Provider API | A manual rail adapter: the system builds the batch, a founder transfers and records the bank reference (§B2) |
| Media | S3 and CDN | An S3-compatible bucket and CDN |
| Hosting | Kubernetes | One Linux VM, 8 GB, Docker Compose (§B2, §B13) |

## Why

Cost and one-person operation at launch, without giving up what is expensive to add later:
separate databases and roles, the outbox in the same transaction, events for every state
change, and schemas used whole and unmodified (plan §A1, §B1).

## What must stay true, so that the profile can be left later

- A service imports nothing from another service (CI's folder-boundary check).
- No service connects to another's database.
- Nothing publishes an event except the relay.
- Consumers are idempotent, and order is kept per aggregate, as a Kafka partition key would.
- Every delivered event is in the archive.

## Differences from the plan's own wording, by later decisions

Node 26 (0003), MongoDB on Atlas (0004), the monorepo in the project root (0005), the MinIO image
(0008), the engines' month functions (0016). PostgreSQL 16 as the plan says (0011).
