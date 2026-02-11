# Emaar Backend Assignemnent: Multi-Tenant Workflow & Approval Engine

A backend system for managing configurable workflows, approval chains, and audit trails across multiple tenants. Built with Express 5, TypeScript (strict mode), Prisma 7, and PostgreSQL.

## Table of Contents

- [Getting Started](#getting-started)
- [Project Structure](#project-structure)
- [Architecture & Design Decisions](#architecture--design-decisions)
- [Multi-Tenant Isolation](#multi-tenant-isolation)
- [Workflow Engine](#workflow-engine)
- [Items & State Transitions](#items--state-transitions)
- [Approvals & Delegation](#approvals--delegation)
- [Concurrency & Idempotency](#concurrency--idempotency)
- [Audit Logging](#audit-logging)
- [SLA & Escalation](#sla--escalation)
- [API Documentation](#api-documentation)
- [Testing](#testing)
- [Known Limitations](#known-limitations)

---

## Getting Started

### Prerequisites

- Node.js 18+
- pnpm (`npm install -g pnpm` if you don't have it)
- PostgreSQL 14+ running and accessible

### Setup

```bash
# Install dependencies
pnpm install

# Copy the example env and fill in your values
cp .env.example .env
```

Edit `.env` with your database connection string and two random 64-char hex strings for JWT secrets. The rest has sensible defaults:

```
DATABASE_URL="postgresql://user:password@localhost:5432/emaar?sslmode=prefer"
JWT_SECRET="<random-64-char-hex>"
JWT_REFRESH_SECRET="<random-64-char-hex>"
```

Then run:

```bash
# Generate Prisma client (must run before migrate)
pnpm db:generate

# Create tables, indexes, enums, foreign keys
pnpm db:migrate

# Populate with test data (users, tenants, workflows, items, SLA rules, delegations)
pnpm db:seed

# Start the dev server (hot-reload via tsx)
pnpm dev
```

The server starts on port 3000 by default (configurable via `PORT` in `.env`).

### Seed Data

The seed creates a realistic dataset so you can test immediately without manually creating 10 entities first:

- **5 users**: karim, hussein, bob, test, approver (all with password `Password123!@`)
- **Company A**: karim is ADMIN, hussein is MEMBER, bob/test/approver are APPROVERs. Has a "Document Approval" workflow with QUORUM strategy (needs 2 of 3 approvals). One item ("Q1 Budget Proposal") is already in review with 1 of 2 needed approvals.
- **Company B**: hussein is ADMIN, karim is MEMBER, bob/test/approver are APPROVERs. Has an "Expense Claim" workflow with SINGLE strategy. One item pending approval.
- **SLA rules**: Both companies: notify and auto-reject after 10 minutes.
- **Delegations**: Bob delegates to Test in Company A.

The seed also creates a system user for cron job actions. The audit log immutability trigger is created by the migration (not the seed).

### Available Scripts

| Command                 | What it does                     |
| ----------------------- | -------------------------------- |
| `pnpm dev`              | Start with hot-reload            |
| `pnpm build`            | Compile TypeScript to `dist/`    |
| `pnpm start`            | Run compiled output (production) |
| `pnpm db:migrate`       | Run pending Prisma migrations    |
| `pnpm db:seed`          | Seed the database                |
| `pnpm db:reset`         | Drop everything and re-seed      |
| `pnpm db:generate`      | Regenerate Prisma client         |
| `pnpm test`             | Run unit + integration tests     |
| `pnpm test:unit`        | Unit tests only                  |
| `pnpm test:integration` | Integration/e2e tests only       |
| `pnpm lint`             | Type-check without emitting      |

---

## Project Structure

```
src/
  config/          # Environment validation, Prisma client setup, logger
  middleware/      # Auth, tenant isolation, idempotency, roles, error handling
  modules/
    auth/          # Register, login, token refresh
    tenants/       # Tenant CRUD, membership management
    workflows/     # Workflow definitions, validation, versioning
    items/         # Item lifecycle, state transitions
    approvals/     # Approval requests, voting, delegation
    audit/         # Audit log queries
    sla/           # SLA rules, breach detection, escalation
  jobs/            # pg-boss cron jobs (SLA breach checker)
  shared/          # Error classes, pagination utils, type declarations, constants
  generated/       # Prisma-generated client (auto-generated, not hand-written)
prisma/
  schema.prisma    # Database schema
  migrations/      # SQL migration files
  seed.ts          # Database seeding
tests/
  unit/            # Pure function tests (approval strategy, workflow validator, pagination)
  integration/     # Tests against a real DB (concurrency, tenant isolation, auth)
  e2e/             # Full request lifecycle tests (approval flows, delegation, workflow lifecycle)
```

Each module follows the same pattern: `schema.ts` (Zod validation) → `routes.ts` (HTTP wiring) → `controller.ts` (parse request, call service) → `service.ts` (business logic, transactions) → `repository.ts` (data access). Not every module needs every file, but the layering is consistent.

---

## Architecture & Design Decisions

- **Strict layering**: Routes → Controller → Service → Repository. Transaction boundaries live in the service layer so business operations + audit logs are always atomic.
- **Prisma query builder** for simple CRUD, **raw SQL** (via `$queryRaw`) for JOINs with aggregation, `FOR UPDATE` locking, and keyset pagination.
- **Zod schemas** co-located with each module for input validation on every endpoint.

---

## Multi-Tenant Isolation

**Strategy: shared database, shared schema, discriminator column (`tenant_id`).**

The alternative is separate schemas or databases per tenant, this doesn't work well when users need to belong to multiple tenants with different roles, which is an explicit requirement. With shared schema, a user just has multiple rows in `tenant_memberships` with different `(tenant_id, user_id, role)` tuples.

### How Isolation is Enforced

**Layer 1: Middleware (`tenant.middleware.ts`):**

Every request that needs tenant context goes through this. It reads the `X-Tenant-ID` header (or falls back to a URL param depending on the API), validates it's a UUID, then does a membership lookup:

```sql
SELECT * FROM tenant_memberships WHERE tenant_id = ? AND user_id = ?
```

If the user isn't a member of that tenant, they get a 403 before any controller code runs. The middleware also loads the user's role in that tenant onto `req.tenantContext`, which drives all downstream RBAC checks.

**Layer 2: Query-level scoping:**

Every query in every repository filters by `tenantId`. When we look up a transition by ID during a state change, we join through the workflow table to verify `workflow.tenantId` matches. This is defense in depth, even if a middleware bug lets a request through, the queries themselves won't return data from another tenant.

### Roles

Three roles: ADMIN, MEMBER, APPROVER. The `requireRole()` middleware checks `req.tenantContext.role` against the allowed list for each route. Admins can manage workflows, members, SLA rules. Members can create items and trigger transitions. Approvers can vote on approval requests assigned to them.

The role is per-tenant and the same user can be an ADMIN in one org and a MEMBER in another.

---

## Workflow Engine

A workflow consists of **states** and **transitions**. Each state has a type:

- `INITIAL`: where items start (exactly one per workflow)
- `INTERMEDIATE`: states in the middle
- `TERMINAL`: final states (at least one per workflow)

Transitions connect states. Each transition specifies which roles can trigger it, whether it requires approval, and if so, what strategy. The validation on create/update (`workflow-validator.ts`) enforces:

- Exactly 1 INITIAL state, at least 1 TERMINAL state
- No duplicate state names or positions
- All transitions reference existing states
- Terminal states have no outgoing transitions
- Non-terminal states must have at least one outgoing transition
- No duplicate from→to transition pairs
- Approval transitions must specify a strategy and a `rejectToStateName`
- BFS reachability check — every terminal state must be reachable from the initial state

If any check fails, the entire workflow is rejected with all specific errors. No partial workflows in the DB.

### Workflow Versioning

When you update a workflow, the original is **not** modified. Instead:

1. The existing workflow row is locked (`SELECT ... FOR UPDATE`)
2. It's deactivated (`isActive = false`)
3. A new workflow row is created with `version = oldVersion + 1` and the same `groupId`
4. Fresh states and transitions are created for the new version

Items created under the old version keep their `workflowId` FK pointing to the old version so they continue to work with the old states and transitions. New items get the latest active version. The `groupId` links all versions of the same logical workflow together, so you can query the version history via `GET /api/workflows/:id/versions`.

This means updating a workflow never breaks in-flight items. That was an explicit requirement in the assignment.

---

## Items & State Transitions

An item belongs to a tenant and a workflow. It starts in the workflow's INITIAL state. Moving it through states works like this:

1. Client sends `POST /api/items/:id/transitions` with `{ transitionId, version }`
2. Inside a transaction, the item row is locked with `SELECT ... FOR UPDATE`
3. The service verifies:
   - The `version` matches (stale-client detection)
   - The transition exists, belongs to this workflow, and its `fromState` matches the item's current state
   - The user's role is in the transition's `allowedRoles`
   - If the transition requires approval, there's a CONSUMED-ready (APPROVED) approval request
4. The item is updated: `current_state_id = toState, version += 1, state_entered_at = NOW()`
5. Any open SLA breaches for this item are auto-resolved
6. An audit log entry is created

If approval is required but not yet obtained, the client gets a `400 APPROVAL_REQUIRED` error telling them to create an approval request first.

The `version` field serves as an optimistic locking mechanism. The UPDATE includes `WHERE version = expectedVersion`, so even in the unlikely event that something slips past the `SELECT FOR UPDATE`, the update itself won't silently overwrite a concurrent change.

---

## Approvals & Delegation

### Approval Flow

1. **Create an approval request**: `POST /api/items/:itemId/approval-requests` with the `transitionId` and a list of `assigneeIds`. The system validates that all assignees are tenant members with APPROVER or ADMIN role, and that the assignee count satisfies the strategy (e.g., QUORUM needs at least `quorum` assignees).

2. **Cast votes**: `POST /api/approval-requests/:id/vote` with `{ decision: "APPROVED" | "REJECTED" }`. Each vote is evaluated against the strategy:
   - **SINGLE**: First vote decides.
   - **ALL**: Any rejection → rejected. All must approve.
   - **QUORUM**: Need `N` approvals. If remaining votes can't mathematically reach the quorum, it's rejected early.

3. **Auto-transition**: When the approval resolves (approved or rejected), the system automatically transitions the item. If approved, it moves to the transition's `toState`. If rejected, it moves to `rejectToState`. This happens inside the same transaction as the final vote, so the entire operation is atomic.

### Delegation

An approver can delegate their approval authority to another user. Delegations can be scoped to a specific workflow or be tenant-wide (null `workflowId`). They have optional expiry dates.

When someone votes as a delegate, the vote records both the voter (`userId`) and who they're acting on behalf of (`delegatedFrom`). The system prevents:

- Voting if the assignee already voted directly
- Voting if another delegate already voted for the same assignee
- Circular delegations (A→B when B→A already exists)
- Self-delegation

---

## Concurrency & Idempotency

This is probably the most important section given the assignment requirements.

### Pessimistic Locking

`SELECT ... FOR UPDATE` on every mutation that could race: item transitions, approval voting, workflow updates, SLA rule changes, delegation revocation, breach resolution.

### Optimistic Locking

Items have a `version` column. Clients send their known version on transitions, stale writes get a 409.

### Idempotency

Every POST/PUT requires an `Idempotency-Key` header (UUID). The middleware uses an atomic `INSERT ... ON CONFLICT DO NOTHING` to deduplicate. Concurrent duplicates, body mismatches, and in-flight collisions are all handled. Successful responses are cached; 5xx responses are not (so retries work).

### TOCTOU Prevention

All validation runs inside the same transaction as the mutation, after acquiring the row lock. No gap between "check" and "use".

---

## Audit Logging

Every meaningful action writes to the `audit_logs` table: item creation, state transitions, approval requests, votes, delegations, workflow changes, membership changes, SLA events.

Each entry records:

- `tenantId`, `entityType`, `entityId`: what was affected
- `action`: what happened (e.g., `ITEM_CREATED`, `APPROVAL_VOTE_APPROVED`)
- `actorId`: who did it
- `oldValue`, `newValue`: JSON snapshots of the before/after state
- `metadata`: additional context (e.g., transition name, whether it was auto-executed)

### Immutability

Audit logs are enforced as append-only at the database level via a PostgreSQL trigger:

```sql
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_modification();
```

The trigger function raises an exception on any UPDATE or DELETE attempt. This runs at the Postgres level, even direct SQL access can't modify audit records.

### Atomicity

Audit entries are created **inside the same transaction** as the operation they record. If the business operation rolls back, the audit entry rolls back with it. No orphaned audit logs for things that didn't actually happen.

---

## SLA & Escalation

This is the optional feature from the assignment, fully implemented.

### Rules

An SLA rule says: for items in workflow X, state Y, if they stay longer than `maxDurationMs`, that's a breach. Each rule links to an escalation transition — when breached, the item can be auto-transitioned (e.g., auto-rejected after sitting in review too long).

### Detection

A pg-boss cron job runs on a configurable schedule (default: every 10 minutes for testing purposes, can be changed in .env file):

1. A **dispatcher** job discovers all tenant IDs and fans out per tenant worker jobs
2. Each **worker** runs `checkAllBreaches(tenantId)` , a single raw SQL query finds items violating SLA rules that don't already have an unresolved breach for that rule
3. New breach records are created in a transaction with audit log entries

### Escalation

After breach detection commits, escalation actions execute:

- `AUTO_TRANSITION`: A batch SQL UPDATE locks all affected items, joins against the configured transitions, and moves all eligible items in one query. Items that have already moved (state mismatch) are skipped. This avoids N individual transactions for N breaches.

When any item transitions (manually or via SLA), its open breaches are auto-resolved via `resolveBreachesForItem`.

### Job Architecture

The pg-boss setup uses a dispatcher → fan-out pattern:

- `sla-breach-check` queue is cron-triggered, finds tenants, enqueues child jobs
- `sla-breach-tenant` queue processes one tenant per job, with retry (2 retries, exponential backoff)
- `singletonKey` per tenant prevents duplicate in-flight jobs
- Concurrency is capped at 5 tenant jobs at a time

---

## API Documentation

Full API documentation with example requests and responses for every endpoint is available on Postman:

**[View API Documentation](https://documenter.getpostman.com/view/32454295/2sBXcBkgTT)**

All list endpoints support cursor-based pagination (`?cursor=...&limit=20`). All POST/PUT requests require an `Idempotency-Key` header (UUID).

### Common Headers

```
Authorization: Bearer <access_token>
X-Tenant-ID: <uuid>
Idempotency-Key: <uuid>       # Required for POST/PUT
Content-Type: application/json
```

---

## Testing

Tests are split into three categories:

**Unit tests** (`tests/unit/`): Pure function tests that don't need a database:

- `approval-strategy.test.ts`: Tests SINGLE, ALL, QUORUM evaluation logic
- `workflow-validator.test.ts`: Tests all validation rules (missing initial state, unreachable terminals, circular transitions, etc.)
- `pagination.test.ts`: Cursor encoding/decoding

**Integration tests** (`tests/integration/`): Run against a real PostgreSQL database:

- `concurrency.test.ts`: Fires concurrent transitions at the same item, verifies exactly one wins (409 for the other). Tests idempotency key deduplication under concurrency. Tests concurrent user registration with the same email.
- `tenant-isolation.test.ts`: Creates two tenants, verifies that Tenant B's admin cannot access Tenant A's items, workflows, audit logs, or approval requests. Also tests RBAC (members can't create workflows, can't view audit logs).
- `auth.test.ts`: Registration, login, token refresh flows.
- `sla-escalation.test.ts`: Tests SLA breach detection and auto-transition escalation.

**E2E tests** (`tests/e2e/`): Full request lifecycle through the HTTP layer:

- `approval-flow.test.ts`: Creates users, tenant, workflow with QUORUM(2) strategy, item, approval request, votes until quorum is met, verifies auto-transition. Tests rejection flow where 2 rejections make quorum impossible.
- `delegation-flow.test.ts`: Tests delegated voting, circular delegation prevention, self-delegation prevention.
- `workflow-lifecycle.test.ts`: Full workflow create → item create → transition → complete lifecycle.

Run all:

```bash
pnpm test
```

Integration/e2e tests need a running PostgreSQL with the schema migrated. You can use the same DB, but its recommended to run it on anoter DB.

---

## Known Limitations

- **No real-time updates.** The frontend has to poll for state changes. WebSockets or SSE would be the natural next step, but the assignment said the frontend is minimal and exists only to validate backend behavior, so I kept it simple.

- **Idempotency key cleanup is lazy.** Expired keys are only deleted when a new request comes in with the same `(tenant_id, key, method, path)`. There's no background sweep. For a production system you'd want a periodic cleanup job or rely on pg-boss for that.

- **No soft-delete.** Deleting an SLA rule or revoking a delegation is a hard state change (flag flip or actual delete). There's no "trash" or undo mechanism. The audit log records what happened, but you can't restore deleted SLA rules from it.

- **SLA `NOTIFY` escalation is log-only.** The escalation action type `NOTIFY` logs a breach but doesn't actually send an email or webhook. Only `AUTO_TRANSITION` has real behavior. A production system would integrate with an email service or push notification system.

- **System user for cron jobs.** SLA breach detection runs as a system user (`00000000-0000-0000-0000-000000000000`) which is created during seed. It can't log in, it only exists so audit logs have a valid `actorId` for automated actions.

- **No token revocation / blacklisting.** JWTs are stateless. If a token is leaked, it's valid until it expires. A production system would use a token blacklist (Redis) or short-lived tokens with session tracking.

- **Approval request reassignment.** Once approvers are assigned to an approval request, they can't be changed. If an approver leaves the organization, the request stays pending until a delegate votes or it's cancelled by the SLA auto-transition. A production system would need admin tooling to reassign or cancel stale requests.

- **No file attachments on items.** Items have a title and description (text only). A real document approval workflow would need file uploads, but that's outside the scope of the project.
