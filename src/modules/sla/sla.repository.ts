import prisma from '../../config/prisma.js';
import { db, type TxClient } from '../../shared/db.js';
import { buildCursorFilter } from '../../shared/pagination.js';

export async function createSlaRule(
  data: {
    tenantId: string;
    workflowId?: string | null;
    stateId?: string | null;
    maxDurationMs: bigint;
    escalationAction: object;
  },
  tx?: TxClient,
) {
  const c = db(tx);
  return c.slaRule.create({
    data: {
      tenantId: data.tenantId,
      workflowId: data.workflowId || null,
      stateId: data.stateId || null,
      maxDurationMs: data.maxDurationMs,
      escalationAction: data.escalationAction as any,
    },
    select: {
      id: true,
      tenantId: true,
      workflowId: true,
      stateId: true,
      maxDurationMs: true,
      escalationAction: true,
      createdAt: true,
      workflow: { select: { id: true, name: true } },
      state: { select: { id: true, name: true, stateType: true } },
    },
  });
}

export async function findSlaRuleById(id: string, tenantId: string) {
  return prisma.slaRule.findFirst({
    where: { id, tenantId },
    select: {
      id: true,
      tenantId: true,
      workflowId: true,
      stateId: true,
      maxDurationMs: true,
      escalationAction: true,
      createdAt: true,
      workflow: { select: { id: true, name: true } },
      state: { select: { id: true, name: true, stateType: true } },
      _count: { select: { breaches: true } },
    },
  });
}

export async function findSlaRules(
  tenantId: string,
  filters: { workflowId?: string; stateId?: string; cursor?: string; limit: number },
) {
  const workflowId = filters.workflowId || null;
  const stateId = filters.stateId || null;
  const cursorClause = buildCursorFilter(filters.cursor, 'sr');

  interface SlaRuleRow {
    id: string;
    tenant_id: string;
    workflow_id: string | null;
    state_id: string | null;
    max_duration_ms: bigint;
    escalation_action: any;
    created_at: Date;
    w_name: string | null;
    s_name: string | null;
    s_state_type: string | null;
  }

  const rows = await prisma.$queryRaw<SlaRuleRow[]>`
    SELECT
      sr.id, sr.tenant_id, sr.workflow_id, sr.state_id,
      sr.max_duration_ms, sr.escalation_action, sr.created_at,
      w.name AS w_name,
      ws.name AS s_name, ws.state_type AS s_state_type
    FROM sla_rules sr
    LEFT JOIN workflows w ON w.id = sr.workflow_id
    LEFT JOIN workflow_states ws ON ws.id = sr.state_id
    WHERE sr.tenant_id = ${tenantId}::uuid
      AND (${workflowId}::uuid IS NULL OR sr.workflow_id = ${workflowId}::uuid)
      AND (${stateId}::uuid IS NULL OR sr.state_id = ${stateId}::uuid)
      AND ${cursorClause}
    ORDER BY sr.created_at DESC, sr.id DESC
    LIMIT ${filters.limit + 1}
  `;

  return rows.map(row => ({
    id: row.id,
    tenantId: row.tenant_id,
    workflowId: row.workflow_id,
    stateId: row.state_id,
    maxDurationMs: row.max_duration_ms,
    escalationAction: row.escalation_action,
    createdAt: row.created_at,
    workflow: row.workflow_id ? { id: row.workflow_id, name: row.w_name! } : null,
    state: row.state_id ? { id: row.state_id, name: row.s_name!, stateType: row.s_state_type! } : null,
  }));
}

export async function findSlaBreaches(
  tenantId: string,
  filters: { resolved?: boolean; slaRuleId?: string; itemId?: string; cursor?: string; limit: number },
) {
  const resolved = filters.resolved !== undefined ? filters.resolved : null;
  const slaRuleId = filters.slaRuleId || null;
  const itemId = filters.itemId || null;
  const cursorClause = buildCursorFilter(filters.cursor, 'sb', 'breached_at');

  interface BreachRow {
    id: string;
    sla_rule_id: string;
    item_id: string;
    breached_at: Date;
    resolved: boolean;
    sr_max_duration_ms: bigint;
    sr_workflow_id: string | null;
    sr_state_id: string | null;
    sr_escalation_action: any;
    i_title: string;
    ws_name: string | null;
    ws_state_type: string | null;
  }

  const rows = await prisma.$queryRaw<BreachRow[]>`
    SELECT
      sb.id, sb.sla_rule_id, sb.item_id, sb.breached_at, sb.resolved,
      sr.max_duration_ms AS sr_max_duration_ms,
      sr.workflow_id AS sr_workflow_id,
      sr.state_id AS sr_state_id,
      sr.escalation_action AS sr_escalation_action,
      i.title AS i_title,
      ws.name AS ws_name, ws.state_type AS ws_state_type
    FROM sla_breaches sb
    JOIN sla_rules sr ON sr.id = sb.sla_rule_id
    JOIN items i ON i.id = sb.item_id
    LEFT JOIN workflow_states ws ON ws.id = i.current_state_id
    WHERE sr.tenant_id = ${tenantId}::uuid
      AND (${resolved}::boolean IS NULL OR sb.resolved = ${resolved})
      AND (${slaRuleId}::uuid IS NULL OR sb.sla_rule_id = ${slaRuleId}::uuid)
      AND (${itemId}::uuid IS NULL OR sb.item_id = ${itemId}::uuid)
      AND ${cursorClause}
    ORDER BY sb.breached_at DESC, sb.id DESC
    LIMIT ${filters.limit + 1}
  `;

  return rows.map(row => ({
    id: row.id,
    slaRuleId: row.sla_rule_id,
    itemId: row.item_id,
    breachedAt: row.breached_at,
    resolved: row.resolved,
    slaRule: {
      maxDurationMs: row.sr_max_duration_ms,
      workflowId: row.sr_workflow_id,
      stateId: row.sr_state_id,
      escalationAction: row.sr_escalation_action,
    },
    item: { id: row.item_id, title: row.i_title },
    currentState: row.ws_name ? { name: row.ws_name, stateType: row.ws_state_type } : null,
  }));
}

export async function findNewBreaches(tenantId: string, tx?: TxClient) {
  const c = db(tx);
  interface BreachCandidate {
    item_id: string;
    sla_rule_id: string;
    escalation_action: unknown;
  }

  return c.$queryRaw<BreachCandidate[]>`
    SELECT i.id AS item_id, sr.id AS sla_rule_id, sr.escalation_action
    FROM items i
    JOIN sla_rules sr
      ON sr.tenant_id = i.tenant_id
      AND (sr.workflow_id IS NULL OR sr.workflow_id = i.workflow_id)
      AND (sr.state_id IS NULL OR sr.state_id = i.current_state_id)
    JOIN workflow_states ws ON ws.id = i.current_state_id
    WHERE i.tenant_id = ${tenantId}::uuid
      AND ws.state_type != 'TERMINAL'
      AND EXTRACT(EPOCH FROM (NOW() - i.state_entered_at)) * 1000 > sr.max_duration_ms
      AND NOT EXISTS (
        SELECT 1 FROM sla_breaches sb
        WHERE sb.sla_rule_id = sr.id
          AND sb.item_id = i.id
          AND sb.resolved = false
      )
  `;
}

export async function createBreaches(
  breaches: Array<{ slaRuleId: string; itemId: string }>,
  tx?: TxClient,
) {
  const c = db(tx);
  if (breaches.length === 0) return [];

  return c.slaBreach.createManyAndReturn({
    data: breaches.map(b => ({
      slaRuleId: b.slaRuleId,
      itemId: b.itemId,
    })),
    select: {
      id: true,
      slaRuleId: true,
      itemId: true,
      breachedAt: true,
      resolved: true,
    },
  });
}

export async function resolveBreachesForItem(itemId: string, tx: TxClient) {
  return tx.slaBreach.updateMany({
    where: { itemId, resolved: false },
    data: { resolved: true },
  });
}
