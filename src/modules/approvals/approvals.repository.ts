import prisma from "../../config/prisma.js";
import { db, type TxClient } from "../../shared/db.js";
import { applyCursorToWhere } from "../../shared/pagination.js";
import {
  Prisma,
  ApprovalStatus,
  VoteDecision,
} from "../../generated/prisma/client.js";

export async function createApprovalRequest(
  itemId: string,
  transitionId: string,
  assigneeIds: string[],
  tx?: TxClient,
) {
  return db(tx).approvalRequest.create({
    data: {
      itemId,
      transitionId,
      status: "PENDING",
      assignees: {
        create: assigneeIds.map((userId) => ({ userId })),
      },
    },
    include: {
      transition: {
        select: {
          id: true,
          name: true,
          approvalStrategy: true,
          approvalQuorum: true,
        },
      },
      assignees: {
        include: {
          user: { select: { id: true, displayName: true, email: true } },
        },
      },
    },
  });
}

export async function findPendingApprovalRequest(
  itemId: string,
  transitionId: string,
  tx?: TxClient,
) {
  const rows = await db(tx).$queryRaw<Array<{ id: string; status: string }>>`
    SELECT id, status FROM approval_requests
    WHERE item_id = ${itemId}::uuid
      AND transition_id = ${transitionId}::uuid
      AND status IN ('PENDING', 'APPROVED')
    FOR UPDATE
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export async function findApprovalRequestsForItem(
  itemId: string,
  tenantId: string,
  cursor?: string,
  limit?: number,
) {
  const where: Prisma.ApprovalRequestWhereInput = {
    itemId,
    item: { tenantId },
  };

  // If no pagination requested then return everthing
  if (!cursor && !limit) {
    return prisma.approvalRequest.findMany({
      where,
      include: {
        transition: {
          select: {
            id: true,
            name: true,
            approvalStrategy: true,
            approvalQuorum: true,
            fromState: { select: { id: true, name: true, stateType: true } },
            toState: { select: { id: true, name: true, stateType: true } },
            rejectToStateId: true,
            rejectToState: { select: { id: true, name: true, stateType: true } },
          },
        },
        votes: {
          include: {
            voter: { select: { id: true, displayName: true, email: true } },
          },
          orderBy: { createdAt: "asc" },
        },
        assignees: {
          include: {
            user: { select: { id: true, displayName: true, email: true } },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  applyCursorToWhere(cursor, where);

  return prisma.approvalRequest.findMany({
    where,
    take: limit ? limit + 1 : undefined,
    include: {
      transition: {
        select: {
          id: true,
          name: true,
          approvalStrategy: true,
          approvalQuorum: true,
          fromState: { select: { id: true, name: true, stateType: true } },
          toState: { select: { id: true, name: true, stateType: true } },
          rejectToStateId: true,
          rejectToState: { select: { id: true, name: true, stateType: true } },
        },
      },
      votes: {
        include: {
          voter: { select: { id: true, displayName: true, email: true } },
        },
        orderBy: { createdAt: "asc" },
      },
      assignees: {
        include: {
          user: { select: { id: true, displayName: true, email: true } },
        },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

export async function lockAndFetchApprovalRequest(
  id: string,
  tenantId: string,
  tx: TxClient,
) {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      status: string;
      item_id: string;
      item_workflow_id: string;
      transition_name: string;
      approval_strategy: string;
      approval_quorum: number | null;
    }>
  >`
    SELECT ar.id, ar.status,
      i.id AS item_id, i.workflow_id AS item_workflow_id,
      wt.name AS transition_name,
      wt.approval_strategy, wt.approval_quorum
    FROM approval_requests ar
    JOIN items i ON i.id = ar.item_id
    JOIN workflow_transitions wt ON wt.id = ar.transition_id
    WHERE ar.id = ${id}::uuid AND i.tenant_id = ${tenantId}::uuid
    FOR UPDATE OF ar
  `;
  if (!rows[0]) return null;

  const assigneeRows = await tx.$queryRaw<Array<{ user_id: string }>>`
    SELECT user_id FROM approval_assignees
    WHERE approval_request_id = ${id}::uuid
  `;
  return {
    ...rows[0],
    assignee_ids: assigneeRows.map((r) => r.user_id),
  };
}

export async function findVoteDecisions(
  approvalRequestId: string,
  tx: TxClient,
) {
  return tx.$queryRaw<Array<{ user_id: string; decision: string }>>`
    SELECT user_id, decision FROM approval_votes
    WHERE approval_request_id = ${approvalRequestId}::uuid
  `;
}

export async function createVote(
  data: {
    approvalRequestId: string;
    userId: string;
    delegatedFrom?: string | null;
    decision: VoteDecision;
    comment?: string | null;
  },
  tx: TxClient,
) {
  return tx.approvalVote.create({
    data: {
      approvalRequestId: data.approvalRequestId,
      userId: data.userId,
      delegatedFrom: data.delegatedFrom || null,
      decision: data.decision,
      comment: data.comment || null,
    },
    include: {
      voter: { select: { id: true, displayName: true, email: true } },
      delegator: { select: { id: true, displayName: true, email: true } },
    },
  });
}

export async function updateApprovalRequestStatus(
  id: string,
  status: ApprovalStatus,
  tx: TxClient,
) {
  return tx.approvalRequest.update({
    where: { id },
    data: {
      status,
      resolvedAt: status !== "PENDING" ? new Date() : null,
    },
  });
}

interface DelegationRow {
  id: string;
  tenant_id: string;
  delegator_id: string;
  delegate_id: string;
  workflow_id: string | null;
  valid_from: Date;
  valid_until: Date | null;
  is_active: boolean;
  created_at: Date;
  del_id: string;
  del_display_name: string;
  del_email: string;
}

function mapDelegationRow(row: DelegationRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    delegatorId: row.delegator_id,
    delegateId: row.delegate_id,
    workflowId: row.workflow_id,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    isActive: row.is_active,
    createdAt: row.created_at,
    delegator: {
      id: row.del_id,
      displayName: row.del_display_name,
      email: row.del_email,
    },
  };
}

export async function findActiveDelegation(
  tenantId: string,
  delegateId: string,
  workflowId: string | null | undefined,
  assigneeIds: string[],
  tx?: TxClient,
) {
  const c = db(tx);
  const wfId = workflowId || null;

  const rows = await c.$queryRaw<DelegationRow[]>`
    SELECT
      d.id, d.tenant_id, d.delegator_id, d.delegate_id, d.workflow_id,
      d.valid_from, d.valid_until, d.is_active, d.created_at,
      u.id AS del_id, u.display_name AS del_display_name, u.email AS del_email
    FROM approval_delegations d
    JOIN users u ON u.id = d.delegator_id
    WHERE d.tenant_id = ${tenantId}::uuid
      AND d.delegate_id = ${delegateId}::uuid
      AND d.is_active = true
      AND d.valid_from <= NOW()
      AND (d.valid_until IS NULL OR d.valid_until >= NOW())
      AND (${wfId}::uuid IS NULL OR d.workflow_id = ${wfId}::uuid OR d.workflow_id IS NULL)
      AND d.delegator_id = ANY(${assigneeIds}::uuid[])
    ORDER BY d.workflow_id ASC NULLS LAST
    LIMIT 1
  `;

  return rows[0] ? mapDelegationRow(rows[0]) : null;
}

export async function findDelegationsForUser(
  tenantId: string,
  userId: string,
  direction: "given" | "received",
  isActive?: boolean,
  cursor?: string,
  limit?: number,
) {
  const where: Prisma.ApprovalDelegationWhereInput = { tenantId };
  if (direction === "given") {
    where.delegatorId = userId;
  } else {
    where.delegateId = userId;
  }
  if (isActive !== undefined) {
    where.isActive = isActive;
  }

  // If no pagination requested return everything too
  if (!cursor && !limit) {
    return prisma.approvalDelegation.findMany({
      where,
      include: {
        delegator: { select: { id: true, displayName: true, email: true } },
        delegate: { select: { id: true, displayName: true, email: true } },
        workflow: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  applyCursorToWhere(cursor, where);

  return prisma.approvalDelegation.findMany({
    where,
    take: limit ? limit + 1 : undefined,
    include: {
      delegator: { select: { id: true, displayName: true, email: true } },
      delegate: { select: { id: true, displayName: true, email: true } },
      workflow: { select: { id: true, name: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

export async function createDelegation(
  data: {
    tenantId: string;
    delegatorId: string;
    delegateId: string;
    workflowId?: string | null;
    validUntil?: Date | null;
  },
  tx?: TxClient,
) {
  return db(tx).approvalDelegation.create({
    data: {
      tenantId: data.tenantId,
      delegatorId: data.delegatorId,
      delegateId: data.delegateId,
      workflowId: data.workflowId || null,
      validUntil: data.validUntil || null,
    },
    include: {
      delegator: { select: { id: true, displayName: true, email: true } },
      delegate: { select: { id: true, displayName: true, email: true } },
      workflow: { select: { id: true, name: true } },
    },
  });
}
