import { TenantRole, StateType, ApprovalStrategy } from '../../generated/prisma/client.js';
import prisma from '../../config/prisma.js';
import { db, type TxClient } from '../../shared/db.js';
import { buildCursorFilter } from '../../shared/pagination.js';

interface StateData {
  name: string;
  stateType: StateType;
  position: number;
}

interface TransitionData {
  fromStateName: string;
  toStateName: string;
  name: string;
  requiresApproval: boolean;
  approvalStrategy?: ApprovalStrategy;
  approvalQuorum?: number;
  allowedRoles?: TenantRole[];
  rejectToStateName?: string;
}

export async function createWorkflow(
  tenantId: string,
  name: string,
  states: StateData[],
  transitions: TransitionData[],
  tx?: TxClient
) {
  const c = db(tx);
  const id = crypto.randomUUID();
  const workflow = await c.workflow.create({
    data: { id, tenantId, name, groupId: id },
  });

  const createdStates = await c.workflowState.createManyAndReturn({
    data: states.map(s => ({ workflowId: workflow.id, name: s.name, stateType: s.stateType, position: s.position })),
  });

  const stateMap = new Map(createdStates.map(s => [s.name, s.id]));

  await c.workflowTransition.createMany({
    data: transitions.map(t => ({
      workflowId: workflow.id,
      fromStateId: stateMap.get(t.fromStateName)!,
      toStateId: stateMap.get(t.toStateName)!,
      rejectToStateId: t.rejectToStateName ? stateMap.get(t.rejectToStateName)! : null,
      name: t.name,
      requiresApproval: t.requiresApproval,
      approvalStrategy: (t.approvalStrategy as ApprovalStrategy) ?? null,
      approvalQuorum: t.approvalQuorum ?? null,
      allowedRoles: (t.allowedRoles as TenantRole[]) ?? ['MEMBER', 'ADMIN'],
    })),
  });

  return findWorkflowById(workflow.id, tenantId, c);
}

export async function findWorkflowById(id: string, tenantId: string, tx?: TxClient) {
  return db(tx).workflow.findFirst({
    where: { id, tenantId },
    include: {
      states: {
        select: { id: true, name: true, stateType: true, position: true },
        orderBy: { position: 'asc' },
      },
      transitions: {
        select: {
          id: true,
          name: true,
          requiresApproval: true,
          approvalStrategy: true,
          approvalQuorum: true,
          allowedRoles: true,
          fromState: { select: { id: true, name: true, stateType: true } },
          toState: { select: { id: true, name: true, stateType: true } },
          rejectToStateId: true,
          rejectToState: { select: { id: true, name: true, stateType: true } },
        },
      },
    },
  });
}

interface WorkflowRow {
  id: string; tenant_id: string; name: string; group_id: string; version: number;
  is_active: boolean; created_at: Date; updated_at: Date;
  states: Array<{ id: string; name: string; stateType: string }>;
}

function mapWorkflowRow(row: WorkflowRow) {
  return {
    id: row.id, tenantId: row.tenant_id, name: row.name,
    groupId: row.group_id, version: row.version, isActive: row.is_active,
    createdAt: row.created_at, updatedAt: row.updated_at,
    states: row.states,
  };
}

export async function findWorkflows(
  tenantId: string,
  filters: { active?: boolean; cursor?: string; limit?: number }
) {
  const isActive = filters.active !== undefined ? filters.active : null;
  const limit = filters.limit || 20;
  const cursorClause = buildCursorFilter(filters.cursor, 'w');

  const rows = await prisma.$queryRaw<WorkflowRow[]>`
    SELECT
      w.id, w.tenant_id, w.name, w.group_id, w.version, w.is_active, w.created_at, w.updated_at,
      COALESCE(
        json_agg(
          json_build_object('id', ws.id, 'name', ws.name, 'stateType', ws.state_type)
          ORDER BY ws.position ASC
        ) FILTER (WHERE ws.id IS NOT NULL),
        '[]'::json
      ) AS states
    FROM workflows w
    LEFT JOIN workflow_states ws ON ws.workflow_id = w.id
    WHERE w.tenant_id = ${tenantId}::uuid
      AND (${isActive}::boolean IS NULL OR w.is_active = ${isActive})
      AND ${cursorClause}
    GROUP BY w.id
    ORDER BY w.created_at DESC, w.id DESC
    LIMIT ${limit + 1}
  `;

  return rows.map(mapWorkflowRow);
}

export async function findWorkflowVersions(tenantId: string, groupId: string) {
  return prisma.workflow.findMany({
    where: { tenantId, groupId },
    include: {
      states: { select: { id: true, name: true, stateType: true }, orderBy: { position: 'asc' } },
    },
    orderBy: { version: 'desc' },
  });
}

export async function deactivateWorkflow(id: string, tenantId: string, tx: TxClient) {
  return tx.workflow.updateMany({
    where: { id, tenantId },
    data: { isActive: false },
  });
}

export async function createWorkflowVersion(
  tenantId: string,
  name: string,
  version: number,
  groupId: string,
  states: StateData[],
  transitions: TransitionData[],
  tx: TxClient
) {
  const workflow = await tx.workflow.create({
    data: { tenantId, name, version, groupId, isActive: true },
  });

  const createdStates = await tx.workflowState.createManyAndReturn({
    data: states.map(s => ({ workflowId: workflow.id, name: s.name, stateType: s.stateType, position: s.position })),
  });

  const stateMap = new Map(createdStates.map(s => [s.name, s.id]));

  await tx.workflowTransition.createMany({
    data: transitions.map(t => ({
      workflowId: workflow.id,
      fromStateId: stateMap.get(t.fromStateName)!,
      toStateId: stateMap.get(t.toStateName)!,
      rejectToStateId: t.rejectToStateName ? stateMap.get(t.rejectToStateName)! : null,
      name: t.name,
      requiresApproval: t.requiresApproval,
      approvalStrategy: (t.approvalStrategy as ApprovalStrategy) ?? null,
      approvalQuorum: t.approvalQuorum ?? null,
      allowedRoles: (t.allowedRoles as TenantRole[]) ?? ['MEMBER', 'ADMIN'],
    })),
  });

  return findWorkflowById(workflow.id, tenantId, tx);
}
