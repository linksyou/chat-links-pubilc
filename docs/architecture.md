# ChatLinks Architecture

This document describes the architecture that exists in the repository today. It does not claim a production SLA or capabilities that require external infrastructure.

## Scope

ChatLinks is a single-user-facing knowledge assistant with five primary workflows:

- authenticated chat sessions with persisted message branches;
- streamed Agent runs with inspectable tool steps and citations;
- optional browser-local workspace tools with explicit change approval;
- versioned PDF, text, and Markdown knowledge ingestion;
- hybrid retrieval diagnostics and repeatable RAG dataset evaluation.

The current deployment target is one Web application, one API process, one PostgreSQL database, and local file storage. External AI providers supply chat completion, embeddings, reranking, and provider-native web research.

## System Context

```mermaid
flowchart LR
  User["User"] --> Web["Vue 3 SPA"]

  subgraph Browser["Browser trust boundary"]
    Web
    Cache["IndexedDB session cache"]
    Workspace["File System Access API"]
    Web <--> Cache
    Web <--> Workspace
  end

  subgraph Server["Application trust boundary"]
    API["NestJS REST + SSE API"]
    Auth["Auth, sessions, messages"]
    Agent["Agent orchestrator + tool registry"]
    Knowledge["Knowledge ingestion + retrieval"]
    API --> Auth
    API --> Agent
    API --> Knowledge
    Agent --> Knowledge
  end

  Web -->|"JWT, REST, SSE"| API
  Agent <-->|"client tool call/result"| Workspace
  Auth --> DB[("PostgreSQL 16")]
  Agent --> DB
  Knowledge --> Vector[("pgvector + tsvector")]
  Vector --- DB
  Knowledge --> Files["Local upload directories"]
  Agent --> Model["OpenAI-compatible model API"]
  Knowledge --> Embedding["Embedding API"]
  Knowledge --> Rerank["Rerank API"]
```

## Runtime Components

| Component | Responsibility | Durable state |
| --- | --- | --- |
| Vue Web | Chat, knowledge operations, Agent step display, workspace approvals, developer metrics | IndexedDB cache and browser tokens |
| NestJS API | Validation, CORS, rate limiting, error normalization, REST/SSE endpoints | None outside database and files |
| Auth | Password login, access JWTs, rotating refresh tokens | Users and hashed refresh tokens |
| Agent orchestrator | Native function-calling loop, cancellation, tool timeouts, persisted run/step records | `AgentRun` and `AgentStep` |
| Knowledge service | Upload/version lifecycle, parsing, chunking, retrieval, activation | Document metadata, versions, chunks |
| PostgreSQL + pgvector | Relational data, full-text index, vector index, transactions | Primary application data |
| Local storage | Attachment and knowledge source files | Files named by server-owned storage keys |
| AI providers | Chat, embedding, rerank, and web research | Provider-dependent |

The application is a modular monolith. NestJS modules separate ownership, while shared transactions and a single deployment unit keep the operational surface appropriate for a self-hosted personal application.

## Agent Request Flow

```mermaid
sequenceDiagram
  participant U as User
  participant W as Web
  participant A as NestJS Agent API
  participant M as Model provider
  participant T as Server tool
  participant F as Browser workspace

  U->>W: Send message and enabled capabilities
  W->>A: POST message, open SSE stream
  A->>M: Messages and allowed tool schemas
  alt Server-side tool
    M-->>A: Native function call
    A->>T: Execute with userId, timeout, cancellation
    T-->>A: Sanitized tool result
  else Browser workspace tool
    M-->>A: Native function call
    A-->>W: client_tool_call event
    W->>F: Read or stage approved local operation
    F-->>W: Bounded result
    W->>A: Complete client tool call
  end
  A->>M: Tool result and next model round
  A-->>W: Deltas, steps, usage, citations, done
```

Server persistence never stores local file contents returned by workspace read/search tools. Workspace writes are staged in the browser and require user approval before they are applied.

## Knowledge Ingestion and Retrieval

```mermaid
flowchart TD
  Upload["Upload PDF, TXT, or Markdown"] --> Validate["Validate type, size, and PDF header"]
  Validate --> Store["Store source file"]
  Store --> Parse["Page-aware text extraction"]
  Parse --> Chunk["Overlap-aware chunks + metadata"]
  Chunk --> Embed["Batched 1024-d embeddings"]
  Embed --> Persist["Persist chunks, vectors, tsvector"]
  Persist --> Activate["Transactionally mark READY and activate"]

  Query["User query"] --> VectorRoute["Vector top candidates"]
  Query --> KeywordRoute["Full-text top candidates"]
  VectorRoute --> RRF["Reciprocal Rank Fusion"]
  KeywordRoute --> RRF
  RRF --> ReRank["Top 20 rerank"]
  ReRank --> Gate["Score gate and Top 5"]
  ReRank -. "provider unavailable" .-> Fallback["RRF + absolute route gates"]
  Gate --> Result["Chunks + page citations"]
  Fallback --> Result
```

Only the authenticated user's active `READY` document versions participate in retrieval. A failed new version keeps its error record and does not replace the currently active version.

## Security Boundaries

- Passwords use bcrypt with cost 12; refresh tokens are random values stored only as SHA-256 hashes and rotate on refresh.
- The API validates DTOs, rejects unknown fields, applies route-aware rate limits, and uses an explicit CORS allowlist in production.
- Provider keys remain in the API environment. Rerank credentials are not reused across provider hosts unless explicitly configured.
- Logs and persisted tool records redact configured credentials and omit browser workspace file contents.
- Browser workspace access is constrained by user-selected directory handles, path traversal checks, sensitive-path blocks, result-size limits, and explicit write approval.
- Access and refresh tokens are currently held in `localStorage`; production hardening should move refresh credentials to secure, `HttpOnly` cookies and enforce a strict CSP.

## Reliability and Failure Modes

| Failure | Current behavior | Remaining production work |
| --- | --- | --- |
| Model request fails | SSE returns a normalized error and the run is marked failed/stopped | Retries, circuit breaker, provider failover |
| Tool hangs | Abort signal fires at the configured tool timeout | Distributed cancellation for multiple API replicas |
| Embedding query fails | Keyword retrieval remains available | Provider failover and alerting |
| Rerank fails | Results degrade to RRF with absolute vector/keyword gates | SLOs and degradation monitoring |
| Ingestion stops mid-job | Startup recovery requeues `PENDING/PROCESSING` versions | Durable job queue and idempotent workers |
| New version fails | Existing current version remains active | Retry UI and dead-letter workflow |
| API process or database fails | Requests fail; committed database transactions remain durable | Health-based restart, backups, HA database |
| Local source file is lost | Metadata can remain but source recovery is unavailable | Object storage, checksums, backup/restore |

## Non-Functional Position

- **Performance:** HNSW vector search, GIN full-text search, batched embedding, route-level code splitting, and bounded retrieval candidate counts are implemented. No public latency percentile is claimed without a fixed dataset and environment.
- **Scalability:** The API is stateless for requests but ingestion uses an in-process serial queue and source files use local disk. Multi-instance deployment requires a durable queue and shared object storage first.
- **Availability:** The repository targets local/self-hosted use and defines health checks; it does not claim an availability percentage.
- **Observability:** Agent runs/steps, latency, token usage, retrieval diagnostics, and redacting application logs exist. Centralized metrics, traces, alerting, and retention policies are not included.
- **Verification:** `npm run verify` runs 52 API tests, 24 Web tests, validates the sample RAG dataset, and produces both production builds.

## Deployment and Evolution

For local use, `compose.yaml` supplies PostgreSQL + pgvector and `npm run dev` starts Web and API processes. A production evolution should preserve module boundaries while replacing local operational dependencies in this order:

1. move source files to versioned object storage and add backup/restore;
2. move ingestion to a durable queue with idempotent workers;
3. add TLS termination, secure cookie refresh tokens, CSP, and secret management;
4. add centralized logs, metrics, traces, alerts, and measured SLOs;
5. scale API replicas only after client-tool coordination and ingestion ownership are externalized.

## Decision Records

- [ADR-0001: Keep a modular monolith](./adr/0001-modular-monolith.md)
- [ADR-0002: Use hybrid retrieval with explicit degradation](./adr/0002-hybrid-rag.md)
