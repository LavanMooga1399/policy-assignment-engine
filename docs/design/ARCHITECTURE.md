# Architecture diagram

```mermaid
flowchart LR
  subgraph Clients
    UI[Admin UI<br/>rules · employees · previews · Why?]
    SVC[Downstream services<br/>payroll · time off · IT · LMS]
  end

  subgraph API["API (Hono)"]
    CMD[Commands<br/>rules · attributes · groups · hires<br/>+ /preview twins]
    READ[Reads<br/>resolve · explain · timeline · audit]
  end

  subgraph Core["Domain core (pure, no I/O)"]
    EVAL[Condition evaluator<br/>+ trace]
    RES[Resolver<br/>precedence · cardinality · defaults]
    TL[Change points →<br/>timeline builder → diff]
  end

  subgraph Async["Reconciliation"]
    Q[(Work queue<br/>employee ids, deduped)]
    W[Reconcile workers]
  end

  subgraph DB["PostgreSQL"]
    SRC[(Source of truth<br/>employees + attribute versions<br/>groups + memberships<br/>policy types · policies<br/>rule versions)]
    SEG[(assignment_segments<br/>materialized timeline)]
    AUD[(audit_events<br/>append-only)]
    OUT[(outbox)]
  end

  UI --> CMD
  UI --> READ
  CMD -->|1 validate + append version| SRC
  CMD -->|2 audit cause| AUD
  CMD -->|3 affected employees| Q
  Q --> W
  W --> TL
  TL --> RES --> EVAL
  W -->|4 diff + save| SEG
  W -->|5 audit each change| AUD
  W -->|6 assignment events| OUT
  OUT --> SVC
  READ --> SEG
  READ -->|explain: replay on date| RES
  READ --> AUD
  SVC -->|who has P? / what does X have?| READ
```

In the prototype the queue and workers are an in-process loop (`reconcile()` in `src/services/engine.ts`) and the stores are an in-memory repository (`src/store/store.ts`) with the same operations.
