# ADR-0001: Keep a Modular Monolith

## Status

Accepted

## Context

ChatLinks combines authentication, chat persistence, Agent orchestration, knowledge ingestion, retrieval, and browser-client tool coordination. These modules share user/session ownership, transactions, SSE event contracts, and one PostgreSQL schema. The project is maintained as a self-hosted portfolio application, so operational simplicity and end-to-end traceability matter more than independent service scaling.

## Decision

Use an npm-workspace monorepo with a Vue SPA and one NestJS API deployment. Keep backend ownership separated by NestJS modules and injectable services. Use PostgreSQL as the shared transactional boundary and expose browser interactions through typed REST/SSE contracts.

## Consequences

### Positive

- one command can build, test, and run the complete system;
- cross-module transactions remain explicit and local;
- Agent streams and client-tool callbacks do not require a message broker;
- module boundaries can be extracted later if measured scaling needs justify it.

### Negative

- backend modules scale together;
- a process failure affects all API capabilities;
- in-process ingestion cannot coordinate across replicas.

### Neutral

- the Web application remains independently deployable as static assets;
- source storage and background work must be externalized before horizontal API scaling.

## Alternatives Considered

**Microservices:** Rejected for now because independent deployments, service authentication, distributed tracing, queues, and failure handling add more operational cost than the current workload warrants.

**Frontend-only application:** Rejected because provider secrets, multi-user isolation, durable knowledge indexing, and token rotation require a trusted server boundary.

**Serverless functions:** Deferred because long-lived SSE streams, PDF ingestion, native dependencies, and local development parity are simpler in a conventional Node process.

## References

- [System architecture](../architecture.md)
- [NestJS modules](../../apps/api/src/app.module.ts)
