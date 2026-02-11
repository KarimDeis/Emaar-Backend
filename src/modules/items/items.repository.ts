import prisma from '../../config/prisma.js';
import { db, type TxClient } from '../../shared/db.js';
import { buildCursorFilter } from '../../shared/pagination.js';

export async function createItem(
  data: { tenantId: string; workflowId: string; currentStateId: string; title: string; description: string; createdBy: string },
  tx?: TxClient
) {
  return db(tx).item.create({
    data: {
      tenantId: data.tenantId,
      workflowId: data.workflowId,
      currentStateId: data.currentStateId,
      title: data.title,
      description: data.description,
      createdBy: data.createdBy,
    },
    include: {
      currentState: { select: { id: true, name: true, stateType: true } },
      workflow: { select: { id: true, name: true, version: true, isActive: true } },
      creator: { select: { id: true, displayName: true, email: true } },
    },
  });
}

export async function findItemById(id: string, tenantId: string, tx?: TxClient) {
  return db(tx).item.findFirst({
    where: { id, tenantId },
    include: {
      currentState: { select: { id: true, name: true, stateType: true } },
      workflow: { select: { id: true, name: true, version: true, isActive: true } },
      creator: { select: { id: true, displayName: true, email: true } },
    },
  });
}

interface ItemRow {
  id: string; tenant_id: string; workflow_id: string; current_state_id: string;
  title: string; description: string; version: number; created_by: string;
  created_at: Date; updated_at: Date;
  ws_id: string; ws_name: string; ws_state_type: string;
  w_id: string; w_name: string; w_version: number; w_is_active: boolean;
  u_id: string; u_display_name: string; u_email: string;
}

function mapItemRow(row: ItemRow) {
  return {
    id: row.id, tenantId: row.tenant_id, workflowId: row.workflow_id,
    currentStateId: row.current_state_id, title: row.title, description: row.description,
    version: row.version, createdBy: row.created_by,
    createdAt: row.created_at, updatedAt: row.updated_at,
    currentState: { id: row.ws_id, name: row.ws_name, stateType: row.ws_state_type },
    workflow: { id: row.w_id, name: row.w_name, version: row.w_version, isActive: row.w_is_active },
    creator: { id: row.u_id, displayName: row.u_display_name, email: row.u_email },
  };
}

export async function findItems(tenantId: string, filters: { workflowId?: string; stateId?: string; createdBy?: string; assignedTo?: string; cursor?: string; limit: number }) {
  const workflowId = filters.workflowId ?? null;
  const stateId = filters.stateId ?? null;
  const createdBy = filters.createdBy ?? null;
  const assignedTo = filters.assignedTo ?? null;
  const cursorClause = buildCursorFilter(filters.cursor, 'i');

  const rows = await prisma.$queryRaw<ItemRow[]>`
    SELECT
      i.id, i.tenant_id, i.workflow_id, i.current_state_id, i.title, i.description,
      i.version, i.created_by, i.created_at, i.updated_at,
      ws.id AS ws_id, ws.name AS ws_name, ws.state_type AS ws_state_type,
      w.id AS w_id, w.name AS w_name, w.version AS w_version, w.is_active AS w_is_active,
      u.id AS u_id, u.display_name AS u_display_name, u.email AS u_email
    FROM items i
    JOIN workflow_states ws ON ws.id = i.current_state_id
    JOIN workflows w ON w.id = i.workflow_id
    JOIN users u ON u.id = i.created_by
    WHERE i.tenant_id = ${tenantId}::uuid
      AND (${workflowId}::uuid IS NULL OR i.workflow_id = ${workflowId}::uuid)
      AND (${stateId}::uuid IS NULL OR i.current_state_id = ${stateId}::uuid)
      AND (${createdBy}::uuid IS NULL OR i.created_by = ${createdBy}::uuid)
      AND (${assignedTo}::uuid IS NULL OR (
        EXISTS (
          SELECT 1 FROM approval_requests ar
          JOIN approval_assignees aa ON aa.approval_request_id = ar.id
          WHERE ar.item_id = i.id
            AND aa.user_id = ${assignedTo}::uuid
        )
        OR EXISTS (
          SELECT 1 FROM approval_requests ar
          JOIN approval_assignees aa ON aa.approval_request_id = ar.id
          JOIN approval_delegations d ON d.delegator_id = aa.user_id
            AND d.tenant_id = ${tenantId}::uuid
            AND d.delegate_id = ${assignedTo}::uuid
            AND d.is_active = true
            AND d.valid_from <= NOW()
            AND (d.valid_until IS NULL OR d.valid_until >= NOW())
            AND (d.workflow_id IS NULL OR d.workflow_id = i.workflow_id)
          WHERE ar.item_id = i.id
        )
      ))
      AND ${cursorClause}
    ORDER BY i.created_at DESC, i.id DESC
    LIMIT ${filters.limit + 1}
  `;

  return rows.map(mapItemRow);
}

interface MyItemRow extends ItemRow {
  t_id: string;
  t_name: string;
  t_slug: string;
}

function mapMyItemRow(row: MyItemRow) {
  return {
    ...mapItemRow(row),
    tenant: { id: row.t_id, name: row.t_name, slug: row.t_slug },
  };
}

export async function findMyItems(userId: string, filters: { cursor?: string; limit: number }) {
  const cursorClause = buildCursorFilter(filters.cursor, 'i');

  const rows = await prisma.$queryRaw<MyItemRow[]>`
    SELECT DISTINCT ON (i.created_at, i.id)
      i.id, i.tenant_id, i.workflow_id, i.current_state_id, i.title, i.description,
      i.version, i.created_by, i.created_at, i.updated_at,
      ws.id AS ws_id, ws.name AS ws_name, ws.state_type AS ws_state_type,
      w.id AS w_id, w.name AS w_name, w.version AS w_version, w.is_active AS w_is_active,
      u.id AS u_id, u.display_name AS u_display_name, u.email AS u_email,
      t.id AS t_id, t.name AS t_name, t.slug AS t_slug
    FROM items i
    JOIN workflow_states ws ON ws.id = i.current_state_id
    JOIN workflows w ON w.id = i.workflow_id
    JOIN users u ON u.id = i.created_by
    JOIN tenants t ON t.id = i.tenant_id
    WHERE (
      i.created_by = ${userId}::uuid
      OR EXISTS (
        SELECT 1 FROM approval_requests ar
        JOIN approval_assignees aa ON aa.approval_request_id = ar.id
        WHERE ar.item_id = i.id
          AND aa.user_id = ${userId}::uuid
      )
      OR EXISTS (
        SELECT 1 FROM approval_requests ar
        JOIN approval_assignees aa ON aa.approval_request_id = ar.id
        JOIN approval_delegations d ON d.delegator_id = aa.user_id
          AND d.tenant_id = i.tenant_id
          AND d.delegate_id = ${userId}::uuid
          AND d.is_active = true
          AND d.valid_from <= NOW()
          AND (d.valid_until IS NULL OR d.valid_until >= NOW())
          AND (d.workflow_id IS NULL OR d.workflow_id = i.workflow_id)
        WHERE ar.item_id = i.id
      )
    )
    AND ${cursorClause}
    ORDER BY i.created_at DESC, i.id DESC
    LIMIT ${filters.limit + 1}
  `;

  return rows.map(mapMyItemRow);
}

export async function lockItemForUpdate(itemId: string, tenantId: string, tx: TxClient) {
  const rows = await tx.$queryRaw<Array<{ id: string; version: number; current_state_id: string; workflow_id: string }>>`
    SELECT id, version, current_state_id, workflow_id FROM items WHERE id = ${itemId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE
  `;
  return rows[0] || null;
}

export async function updateItemState(
  itemId: string,
  tenantId: string,
  expectedVersion: number,
  newStateId: string,
  tx: TxClient
) {
  const result = await tx.item.updateMany({
    where: { id: itemId, tenantId, version: expectedVersion },
    data: {
      currentStateId: newStateId,
      version: { increment: 1 },
      stateEnteredAt: new Date(),
    },
  });
  return result.count;
}

export async function findTransitionById(transitionId: string, tenantId: string, tx?: TxClient) {
  return db(tx).workflowTransition.findFirst({
    where: { id: transitionId, workflow: { tenantId } },
    include: {
      fromState: { select: { id: true, name: true, stateType: true } },
      toState: { select: { id: true, name: true, stateType: true } },
      rejectToState: { select: { id: true, name: true, stateType: true } },
    },
  });
}

interface TransitionWithApprovalRow {
  id: string; workflow_id: string; from_state_id: string; to_state_id: string;
  reject_to_state_id: string | null;
  name: string; requires_approval: boolean; approval_strategy: string | null;
  approval_quorum: number | null; allowed_roles: string[];
  fs_id: string; fs_name: string; fs_state_type: string;
  ts_id: string; ts_name: string; ts_state_type: string;
  rs_id: string | null; rs_name: string | null; rs_state_type: string | null;
  ar_status: string | null;
}

export async function findTransitionsWithApprovalStatus(
  workflowId: string,
  currentStateId: string,
  itemId: string,
  tenantId: string,
) {
  const rows = await prisma.$queryRaw<TransitionWithApprovalRow[]>`
    SELECT
      wt.id, wt.workflow_id, wt.from_state_id, wt.to_state_id, wt.reject_to_state_id, wt.name,
      wt.requires_approval, wt.approval_strategy, wt.approval_quorum, wt.allowed_roles,
      fs.id AS fs_id, fs.name AS fs_name, fs.state_type AS fs_state_type,
      ts.id AS ts_id, ts.name AS ts_name, ts.state_type AS ts_state_type,
      rs.id AS rs_id, rs.name AS rs_name, rs.state_type AS rs_state_type,
      ar.status AS ar_status
    FROM workflow_transitions wt
    JOIN workflow_states fs ON fs.id = wt.from_state_id
    JOIN workflow_states ts ON ts.id = wt.to_state_id
    LEFT JOIN workflow_states rs ON rs.id = wt.reject_to_state_id
    LEFT JOIN LATERAL (
      SELECT status FROM approval_requests
      WHERE item_id = ${itemId}::uuid
        AND transition_id = wt.id
        AND status IN ('PENDING'::approval_status, 'APPROVED'::approval_status, 'REJECTED'::approval_status)
      ORDER BY created_at DESC
      LIMIT 1
    ) ar ON true
    WHERE wt.workflow_id = ${workflowId}::uuid
      AND wt.from_state_id = ${currentStateId}::uuid
      AND EXISTS (SELECT 1 FROM workflows w WHERE w.id = wt.workflow_id AND w.tenant_id = ${tenantId}::uuid)
  `;

  return rows.map(row => ({
    id: row.id,
    workflowId: row.workflow_id,
    fromStateId: row.from_state_id,
    toStateId: row.to_state_id,
    rejectToStateId: row.reject_to_state_id,
    name: row.name,
    requiresApproval: row.requires_approval,
    approvalStrategy: row.approval_strategy,
    approvalQuorum: row.approval_quorum,
    allowedRoles: row.allowed_roles,
    fromState: { id: row.fs_id, name: row.fs_name, stateType: row.fs_state_type },
    toState: { id: row.ts_id, name: row.ts_name, stateType: row.ts_state_type },
    rejectToState: row.rs_id ? { id: row.rs_id, name: row.rs_name!, stateType: row.rs_state_type! } : null,
    arStatus: row.ar_status,
  }));
}

export async function findItemSnapshot(id: string, tenantId: string, tx?: TxClient) {
  return db(tx).item.findFirst({
    where: { id, tenantId },
    select: {
      id: true,
      version: true,
      currentStateId: true,
      currentState: { select: { id: true, name: true, stateType: true } },
    },
  });
}
