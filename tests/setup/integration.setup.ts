import prisma from "../../src/config/prisma.js";

const CLEANUP_SQL = `TRUNCATE
  approval_votes,
  approval_assignees,
  approval_requests,
  approval_delegations,
  sla_breaches,
  sla_rules,
  idempotency_keys,
  items,
  workflow_transitions,
  workflow_states,
  workflows,
  audit_logs,
  tenant_memberships,
  tenants,
  users
  CASCADE`;

beforeAll(async () => {
  await prisma.$connect();
  await prisma.$executeRawUnsafe("ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_immutable");
  await prisma.$executeRawUnsafe(CLEANUP_SQL);
  await prisma.$executeRawUnsafe("ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_immutable");
});

afterAll(async () => {
  await prisma.$executeRawUnsafe("ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_immutable");
  await prisma.$executeRawUnsafe(CLEANUP_SQL);
  await prisma.$executeRawUnsafe("ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_immutable");
  await prisma.$disconnect();
});
