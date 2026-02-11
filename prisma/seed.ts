import "dotenv/config";
import crypto from "crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import bcryptjs from "bcryptjs";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log("Seeding database...");

  // Clean existing data
  await prisma.$executeRawUnsafe(
    `ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_immutable`,
  );
  await prisma.$transaction([
    prisma.slaBreach.deleteMany(),
    prisma.slaRule.deleteMany(),
    prisma.idempotencyKey.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.approvalVote.deleteMany(),
    prisma.approvalRequest.deleteMany(),
    prisma.approvalDelegation.deleteMany(),
    prisma.item.deleteMany(),
    prisma.workflowTransition.deleteMany(),
    prisma.workflowState.deleteMany(),
    prisma.workflow.deleteMany(),
    prisma.tenantMembership.deleteMany(),
    prisma.tenant.deleteMany(),
    prisma.user.deleteMany(),
  ]);
  await prisma.$executeRawUnsafe(
    `ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_immutable`,
  );

  // Re-create the system user
  await prisma.$executeRawUnsafe(`
    INSERT INTO users (id, email, password_hash, display_name, updated_at)
    VALUES (
      '00000000-0000-0000-0000-000000000000',
      'system@internal',
      '$NOLOGIN$',
      'System',
      CURRENT_TIMESTAMP
    )
    ON CONFLICT (id) DO NOTHING
  `);
  console.log("System user re-created");

  const hash = async (pw: string) => bcryptjs.hash(pw, 10);
  const password = "Password123!@";

  const karim = await prisma.user.create({
    data: {
      email: "karim@test.com",
      passwordHash: await hash(password),
      displayName: "Karim",
    },
  });
  const hussein = await prisma.user.create({
    data: {
      email: "hussein@test.com",
      passwordHash: await hash(password),
      displayName: "Hussein",
    },
  });
  const bob = await prisma.user.create({
    data: {
      email: "bob@test.com",
      passwordHash: await hash(password),
      displayName: "Bob",
    },
  });
  const test = await prisma.user.create({
    data: {
      email: "test@test.com",
      passwordHash: await hash(password),
      displayName: "Test",
    },
  });
  const approver = await prisma.user.create({
    data: {
      email: "approver@test.com",
      passwordHash: await hash(password),
      displayName: "Approver",
    },
  });

  console.log(
    "Users created: karim, hussein, bob, test, approver (password: Password123!@)",
  );

  const companyA = await prisma.tenant.create({
    data: { name: "Company A", slug: "company-a" },
  });

  await prisma.tenantMembership.createMany({
    data: [
      { tenantId: companyA.id, userId: karim.id, role: "ADMIN" },
      { tenantId: companyA.id, userId: hussein.id, role: "MEMBER" },
      { tenantId: companyA.id, userId: bob.id, role: "APPROVER" },
      { tenantId: companyA.id, userId: test.id, role: "APPROVER" },
      { tenantId: companyA.id, userId: approver.id, role: "APPROVER" },
    ],
  });

  console.log(
    "Company A created — Karim(ADMIN), Hussein(MEMBER), Bob(APPROVER), Test(APPROVER), Approver(APPROVER)",
  );

  const wfAId = crypto.randomUUID();
  const wfA = await prisma.workflow.create({
    data: {
      id: wfAId,
      tenantId: companyA.id,
      name: "Document Approval",
      groupId: wfAId,
    },
  });

  const wfA_draft = await prisma.workflowState.create({
    data: {
      workflowId: wfA.id,
      name: "Draft",
      stateType: "INITIAL",
      position: 0,
    },
  });
  const wfA_review = await prisma.workflowState.create({
    data: {
      workflowId: wfA.id,
      name: "In Review",
      stateType: "INTERMEDIATE",
      position: 1,
    },
  });
  const wfA_approved = await prisma.workflowState.create({
    data: {
      workflowId: wfA.id,
      name: "Approved",
      stateType: "TERMINAL",
      position: 2,
    },
  });
  const wfA_rejected = await prisma.workflowState.create({
    data: {
      workflowId: wfA.id,
      name: "Rejected",
      stateType: "TERMINAL",
      position: 3,
    },
  });

  const wfA_submit = await prisma.workflowTransition.create({
    data: {
      workflowId: wfA.id,
      fromStateId: wfA_draft.id,
      toStateId: wfA_review.id,
      name: "Submit for Review",
      allowedRoles: ["MEMBER", "ADMIN"],
    },
  });
  const wfA_approve = await prisma.workflowTransition.create({
    data: {
      workflowId: wfA.id,
      fromStateId: wfA_review.id,
      toStateId: wfA_approved.id,
      rejectToStateId: wfA_rejected.id,
      name: "Approve",
      requiresApproval: true,
      approvalStrategy: "QUORUM",
      approvalQuorum: 2,
      allowedRoles: ["ADMIN"],
    },
  });
  // SLA-only transition for auto-reject escalation (cron job uses this)
  const wfA_slaReject = await prisma.workflowTransition.create({
    data: {
      workflowId: wfA.id,
      fromStateId: wfA_review.id,
      toStateId: wfA_rejected.id,
      name: "SLA Auto-Reject",
      allowedRoles: ["ADMIN"],
    },
  });

  console.log("Company A workflow created: Document Approval (QUORUM 2)");

  const itemA = await prisma.item.create({
    data: {
      tenantId: companyA.id,
      workflowId: wfA.id,
      currentStateId: wfA_review.id,
      title: "Q1 Budget Proposal",
      description: "Budget proposal for Q1 2026 engineering hiring",
      createdBy: hussein.id,
      version: 2,
    },
  });

  // Item was submitted (Draft → In Review), now pending approval
  const arA = await prisma.approvalRequest.create({
    data: { itemId: itemA.id, transitionId: wfA_approve.id, status: "PENDING" },
  });

  await prisma.approvalAssignee.createMany({
    data: [
      { approvalRequestId: arA.id, userId: bob.id },
      { approvalRequestId: arA.id, userId: test.id },
      { approvalRequestId: arA.id, userId: approver.id },
    ],
  });

  await prisma.approvalVote.create({
    data: {
      approvalRequestId: arA.id,
      userId: bob.id,
      decision: "APPROVED",
      comment: "Looks good",
    },
  });

  console.log(
    "Company A item created: 'Q1 Budget Proposal' (In Review, 1/2 approvals)",
  );

  const auditA = [
    {
      tenantId: companyA.id,
      entityType: "MEMBERSHIP",
      entityId: companyA.id,
      action: "MEMBER_ADDED",
      actorId: karim.id,
      newValue: { email: "hussein@test.com", role: "MEMBER" },
    },
    {
      tenantId: companyA.id,
      entityType: "MEMBERSHIP",
      entityId: companyA.id,
      action: "MEMBER_ADDED",
      actorId: karim.id,
      newValue: { email: "bob@test.com", role: "APPROVER" },
    },
    {
      tenantId: companyA.id,
      entityType: "MEMBERSHIP",
      entityId: companyA.id,
      action: "MEMBER_ADDED",
      actorId: karim.id,
      newValue: { email: "test@test.com", role: "APPROVER" },
    },
    {
      tenantId: companyA.id,
      entityType: "MEMBERSHIP",
      entityId: companyA.id,
      action: "MEMBER_ADDED",
      actorId: karim.id,
      newValue: { email: "approver@test.com", role: "APPROVER" },
    },
    {
      tenantId: companyA.id,
      entityType: "WORKFLOW",
      entityId: wfA.id,
      action: "WORKFLOW_CREATED",
      actorId: karim.id,
      newValue: { name: "Document Approval", version: 1 },
    },
    {
      tenantId: companyA.id,
      entityType: "ITEM",
      entityId: itemA.id,
      action: "ITEM_CREATED",
      actorId: hussein.id,
      newValue: { title: "Q1 Budget Proposal" },
    },
    {
      tenantId: companyA.id,
      entityType: "ITEM",
      entityId: itemA.id,
      action: "ITEM_SUBMITTED",
      actorId: hussein.id,
      oldValue: { stateName: "Draft" },
      newValue: { stateName: "In Review" },
      metadata: { transitionName: "Submit for Review" },
    },
    {
      tenantId: companyA.id,
      entityType: "ITEM",
      entityId: itemA.id,
      action: "APPROVAL_REQUESTED",
      actorId: hussein.id,
      newValue: { approvalRequestId: arA.id, transitionName: "Approve" },
    },
    {
      tenantId: companyA.id,
      entityType: "ITEM",
      entityId: itemA.id,
      action: "APPROVAL_VOTE_APPROVED",
      actorId: bob.id,
      newValue: {
        decision: "APPROVED",
        comment: "Looks good",
        approvalRequestId: arA.id,
        transitionName: "Approve",
      },
    },
  ];

  const companyB = await prisma.tenant.create({
    data: { name: "Company B", slug: "company-b" },
  });

  await prisma.tenantMembership.createMany({
    data: [
      { tenantId: companyB.id, userId: hussein.id, role: "ADMIN" },
      { tenantId: companyB.id, userId: karim.id, role: "MEMBER" },
      { tenantId: companyB.id, userId: bob.id, role: "APPROVER" },
      { tenantId: companyB.id, userId: test.id, role: "APPROVER" },
      { tenantId: companyB.id, userId: approver.id, role: "APPROVER" },
    ],
  });

  console.log(
    "Company B created — Hussein(ADMIN), Karim(MEMBER), Bob(APPROVER), Test(APPROVER), Approver(APPROVER)",
  );

  const wfBId = crypto.randomUUID();
  const wfB = await prisma.workflow.create({
    data: {
      id: wfBId,
      tenantId: companyB.id,
      name: "Expense Claim",
      groupId: wfBId,
    },
  });

  const wfB_draft = await prisma.workflowState.create({
    data: {
      workflowId: wfB.id,
      name: "Draft",
      stateType: "INITIAL",
      position: 0,
    },
  });
  const wfB_pending = await prisma.workflowState.create({
    data: {
      workflowId: wfB.id,
      name: "Pending Approval",
      stateType: "INTERMEDIATE",
      position: 1,
    },
  });
  const wfB_approved = await prisma.workflowState.create({
    data: {
      workflowId: wfB.id,
      name: "Approved",
      stateType: "TERMINAL",
      position: 2,
    },
  });
  const wfB_rejected = await prisma.workflowState.create({
    data: {
      workflowId: wfB.id,
      name: "Rejected",
      stateType: "TERMINAL",
      position: 3,
    },
  });

  const wfB_submit = await prisma.workflowTransition.create({
    data: {
      workflowId: wfB.id,
      fromStateId: wfB_draft.id,
      toStateId: wfB_pending.id,
      name: "Submit",
      allowedRoles: ["MEMBER", "ADMIN"],
    },
  });
  const wfB_approve = await prisma.workflowTransition.create({
    data: {
      workflowId: wfB.id,
      fromStateId: wfB_pending.id,
      toStateId: wfB_approved.id,
      rejectToStateId: wfB_rejected.id,
      name: "Approve",
      requiresApproval: true,
      approvalStrategy: "SINGLE",
      allowedRoles: ["ADMIN"],
    },
  });
  // SLA-only transition for auto-reject escalation (cron job uses this)
  const wfB_slaReject = await prisma.workflowTransition.create({
    data: {
      workflowId: wfB.id,
      fromStateId: wfB_pending.id,
      toStateId: wfB_rejected.id,
      name: "SLA Auto-Reject",
      allowedRoles: ["ADMIN"],
    },
  });

  console.log("Company B workflow created: Expense Claim (SINGLE approval)");

  const itemB = await prisma.item.create({
    data: {
      tenantId: companyB.id,
      workflowId: wfB.id,
      currentStateId: wfB_pending.id,
      title: "Office Supplies Reimbursement",
      description: "Reimbursement for printer paper and ink cartridges",
      createdBy: karim.id,
      version: 2,
    },
  });

  const arB = await prisma.approvalRequest.create({
    data: { itemId: itemB.id, transitionId: wfB_approve.id, status: "PENDING" },
  });

  await prisma.approvalAssignee.createMany({
    data: [
      { approvalRequestId: arB.id, userId: bob.id },
      { approvalRequestId: arB.id, userId: test.id },
      { approvalRequestId: arB.id, userId: approver.id },
    ],
  });

  console.log(
    "Company B item created: 'Office Supplies Reimbursement' (Pending Approval, 0/1)",
  );

  const auditB = [
    {
      tenantId: companyB.id,
      entityType: "MEMBERSHIP",
      entityId: companyB.id,
      action: "MEMBER_ADDED",
      actorId: hussein.id,
      newValue: { email: "karim@test.com", role: "MEMBER" },
    },
    {
      tenantId: companyB.id,
      entityType: "MEMBERSHIP",
      entityId: companyB.id,
      action: "MEMBER_ADDED",
      actorId: hussein.id,
      newValue: { email: "bob@test.com", role: "APPROVER" },
    },
    {
      tenantId: companyB.id,
      entityType: "MEMBERSHIP",
      entityId: companyB.id,
      action: "MEMBER_ADDED",
      actorId: hussein.id,
      newValue: { email: "test@test.com", role: "APPROVER" },
    },
    {
      tenantId: companyB.id,
      entityType: "MEMBERSHIP",
      entityId: companyB.id,
      action: "MEMBER_ADDED",
      actorId: hussein.id,
      newValue: { email: "approver@test.com", role: "APPROVER" },
    },
    {
      tenantId: companyB.id,
      entityType: "WORKFLOW",
      entityId: wfB.id,
      action: "WORKFLOW_CREATED",
      actorId: hussein.id,
      newValue: { name: "Expense Claim", version: 1 },
    },
    {
      tenantId: companyB.id,
      entityType: "ITEM",
      entityId: itemB.id,
      action: "ITEM_CREATED",
      actorId: karim.id,
      newValue: { title: "Office Supplies Reimbursement" },
    },
    {
      tenantId: companyB.id,
      entityType: "ITEM",
      entityId: itemB.id,
      action: "ITEM_SUBMITTED",
      actorId: karim.id,
      oldValue: { stateName: "Draft" },
      newValue: { stateName: "Pending Approval" },
      metadata: { transitionName: "Submit" },
    },
    {
      tenantId: companyB.id,
      entityType: "ITEM",
      entityId: itemB.id,
      action: "APPROVAL_REQUESTED",
      actorId: karim.id,
      newValue: { approvalRequestId: arB.id, transitionName: "Approve" },
    },
  ];

  for (const entry of [...auditA, ...auditB]) {
    await prisma.auditLog.create({
      data: {
        tenantId: entry.tenantId,
        entityType: entry.entityType,
        entityId: entry.entityId,
        action: entry.action,
        actorId: entry.actorId,
        oldValue: (entry as any).oldValue || undefined,
        newValue: (entry as any).newValue || undefined,
        metadata: (entry as any).metadata || {},
      },
    });
  }

  console.log("Audit logs created");

  await prisma.slaRule.create({
    data: {
      tenantId: companyA.id,
      workflowId: wfA.id,
      stateId: wfA_review.id,
      maxDurationMs: BigInt(10 * 60 * 1000), // 10 minutes
      escalationAction: {
        type: "NOTIFY",
        metadata: { message: "Document has been in review for over 10 minutes" },
      },
    },
  });
  await prisma.slaRule.create({
    data: {
      tenantId: companyA.id,
      workflowId: wfA.id,
      stateId: wfA_review.id,
      maxDurationMs: BigInt(10 * 60 * 1000), // 10 minutes
      escalationAction: {
        type: "AUTO_TRANSITION",
        metadata: { transitionId: wfA_slaReject.id },
      },
    },
  });

  await prisma.slaRule.create({
    data: {
      tenantId: companyB.id,
      workflowId: wfB.id,
      stateId: wfB_pending.id,
      maxDurationMs: BigInt(10 * 60 * 1000), // 10 minutes
      escalationAction: {
        type: "NOTIFY",
        metadata: { message: "Expense claim pending approval for over 10 minutes" },
      },
    },
  });
  await prisma.slaRule.create({
    data: {
      tenantId: companyB.id,
      workflowId: wfB.id,
      stateId: wfB_pending.id,
      maxDurationMs: BigInt(10 * 60 * 1000), // 10 minutes
      escalationAction: {
        type: "AUTO_TRANSITION",
        metadata: { transitionId: wfB_slaReject.id },
      },
    },
  });

  console.log("SLA rules created");

  await prisma.approvalDelegation.create({
    data: {
      tenantId: companyA.id,
      delegatorId: bob.id,
      delegateId: test.id,
      workflowId: wfA.id,
      validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  });

  console.log("Delegations created");
  console.log("\n=== Seed completed! ===");
  console.log("All users password: Password123!@");
  console.log(
    "Company A: karim(admin), hussein(member), bob(approver), test(approver), approver(approver)",
  );
  console.log(
    "Company B: hussein(admin), karim(member), bob(approver), test(approver), approver(approver)",
  );
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
