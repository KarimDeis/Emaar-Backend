import * as slaRepo from "./sla.repository.js";
import {
  CreateSlaRuleInput,
  UpdateSlaRuleInput,
  ListSlaRulesQuery,
  ListSlaBreachesQuery,
} from "./sla.schema.js";
import prisma from "../../config/prisma.js";
import { logger } from "../../config/logger.config.js";
import {
  NotFoundError,
  BusinessRuleError,
  ConflictError,
} from "../../shared/errors.js";
import { paginate, encodeCursor } from "../../shared/pagination.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { executeEscalations } from "./sla.escalation.js";

function buildEscalationAction(transitionId: string) {
  return { type: "AUTO_TRANSITION" as const, metadata: { transitionId } };
}

export async function createSlaRule(
  tenantId: string,
  input: CreateSlaRuleInput,
  actorId: string,
) {
  return prisma.$transaction(async (tx) => {
    const workflow = await tx.workflow.findFirst({
      where: { id: input.workflowId, tenantId },
      select: { id: true },
    });
    if (!workflow) throw new NotFoundError("WORKFLOW_NOT_FOUND");

    if (input.stateId) {
      const state = await tx.workflowState.findFirst({
        where: {
          id: input.stateId,
          workflowId: input.workflowId,
          workflow: { tenantId },
        },
        select: { id: true, stateType: true },
      });
      if (!state) throw new NotFoundError("STATE_NOT_FOUND");
      if (state.stateType === "TERMINAL") {
        throw new BusinessRuleError(
          "INVALID_SLA_STATE",
          "SLA rules cannot target terminal states",
        );
      }
    }

    const transition = await tx.workflowTransition.findFirst({
      where: {
        id: input.transitionId,
        workflowId: input.workflowId,
        workflow: { tenantId },
      },
      select: { id: true, fromStateId: true },
    });
    if (!transition) throw new NotFoundError("TRANSITION_NOT_FOUND");
    if (input.stateId && transition.fromStateId !== input.stateId) {
      throw new BusinessRuleError(
        "TRANSITION_STATE_MISMATCH",
        "The transition does not originate from the specified state",
      );
    }

    const escalationAction = buildEscalationAction(input.transitionId);

    const rule = await slaRepo.createSlaRule(
      {
        tenantId,
        workflowId: input.workflowId,
        stateId: input.stateId || null,
        maxDurationMs: BigInt(input.maxDurationMs),
        escalationAction,
      },
      tx,
    );

    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "SLA_RULE",
        entityId: rule.id,
        action: AUDIT_ACTIONS.SLA_RULE_CREATED,
        actorId,
        newValue: {
          workflowId: input.workflowId,
          stateId: input.stateId || null,
          maxDurationMs: input.maxDurationMs,
          transitionId: input.transitionId,
        },
      },
    });

    logger.info({ slaRuleId: rule.id, tenantId }, "sla.rule_created");

    return serializeRule(rule);
  });
}

export async function getSlaRule(tenantId: string, id: string) {
  const rule = await slaRepo.findSlaRuleById(id, tenantId);
  if (!rule) throw new NotFoundError("SLA_RULE_NOT_FOUND");
  return serializeRule(rule);
}

export async function listSlaRules(
  tenantId: string,
  filters: ListSlaRulesQuery,
) {
  const limit = filters.limit || 20;
  const results = await slaRepo.findSlaRules(tenantId, { ...filters, limit });
  const { data, pagination } = paginate(results, limit);
  return { data: data.map(serializeRule), pagination };
}

export async function updateSlaRule(
  tenantId: string,
  id: string,
  input: UpdateSlaRuleInput,
  actorId: string,
) {
  return prisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<
      Array<{
        id: string;
        workflow_id: string;
        state_id: string | null;
        max_duration_ms: bigint;
        escalation_action: any;
      }>
    >`
      SELECT id, workflow_id, state_id, max_duration_ms, escalation_action FROM sla_rules
      WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid
      FOR UPDATE
    `;
    const existing = lockedRows[0];
    if (!existing) throw new NotFoundError("SLA_RULE_NOT_FOUND");

    const updateData: { maxDurationMs?: bigint; escalationAction?: object } =
      {};
    if (input.maxDurationMs !== undefined)
      updateData.maxDurationMs = BigInt(input.maxDurationMs);
    if (input.transitionId !== undefined) {
      const transition = await tx.workflowTransition.findFirst({
        where: {
          id: input.transitionId,
          workflowId: existing.workflow_id,
          workflow: { tenantId },
        },
        select: { id: true, fromStateId: true },
      });
      if (!transition) throw new NotFoundError("TRANSITION_NOT_FOUND");
      if (existing.state_id && transition.fromStateId !== existing.state_id) {
        throw new BusinessRuleError(
          "TRANSITION_STATE_MISMATCH",
          "The transition does not originate from the rule's target state",
        );
      }
      updateData.escalationAction = buildEscalationAction(input.transitionId);
    }

    if (Object.keys(updateData).length === 0) {
      throw new BusinessRuleError("EMPTY_UPDATE", "No fields to update");
    }

    const updated = await tx.slaRule.update({
      where: { id },
      data: updateData,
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

    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "SLA_RULE",
        entityId: id,
        action: AUDIT_ACTIONS.SLA_RULE_UPDATED,
        actorId,
        oldValue: {
          maxDurationMs: Number(existing.max_duration_ms),
          escalationAction: existing.escalation_action,
        },
        newValue: {
          maxDurationMs: Number(updated.maxDurationMs),
          escalationAction: updated.escalationAction as any,
        },
      },
    });

    logger.info({ slaRuleId: id, tenantId }, "sla.rule_updated");

    return serializeRule(updated);
  });
}

export async function deleteSlaRule(
  tenantId: string,
  id: string,
  actorId: string,
) {
  return prisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<
      Array<{
        id: string;
        workflow_id: string;
        state_id: string | null;
        max_duration_ms: bigint;
        escalation_action: any;
      }>
    >`
      SELECT id, workflow_id, state_id, max_duration_ms, escalation_action FROM sla_rules
      WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid
      FOR UPDATE
    `;
    const existing = lockedRows[0];
    if (!existing) throw new NotFoundError("SLA_RULE_NOT_FOUND");

    await tx.slaRule.delete({ where: { id } });

    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "SLA_RULE",
        entityId: id,
        action: AUDIT_ACTIONS.SLA_RULE_DELETED,
        actorId,
        oldValue: {
          workflowId: existing.workflow_id,
          stateId: existing.state_id,
          maxDurationMs: Number(existing.max_duration_ms),
          escalationAction: existing.escalation_action,
        },
      },
    });

    logger.info({ slaRuleId: id, tenantId }, "sla.rule_deleted");

    return { id };
  });
}

export async function listSlaBreaches(
  tenantId: string,
  filters: ListSlaBreachesQuery,
) {
  const limit = filters.limit || 20;
  const results = await slaRepo.findSlaBreaches(tenantId, {
    ...filters,
    limit,
  });
  const hasMore = results.length > limit;
  const data = hasMore ? results.slice(0, limit) : results;
  const cursor =
    data.length > 0
      ? encodeCursor({
          id: data[data.length - 1].id,
          createdAt: data[data.length - 1].breachedAt,
        })
      : null;
  return { data: data.map(serializeBreach), pagination: { cursor, hasMore } };
}

export async function resolveBreach(
  tenantId: string,
  id: string,
  actorId: string,
) {
  return prisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<
      Array<{ id: string; resolved: boolean }>
    >`
      SELECT sb.id, sb.resolved FROM sla_breaches sb
      JOIN sla_rules sr ON sr.id = sb.sla_rule_id
      WHERE sb.id = ${id}::uuid AND sr.tenant_id = ${tenantId}::uuid
      FOR UPDATE OF sb
    `;
    const existing = lockedRows[0];
    if (!existing) throw new NotFoundError("SLA_BREACH_NOT_FOUND");
    if (existing.resolved) {
      throw new ConflictError("Breach is already resolved");
    }

    await tx.slaBreach.update({ where: { id }, data: { resolved: true } });

    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "SLA_BREACH",
        entityId: id,
        action: AUDIT_ACTIONS.SLA_BREACH_RESOLVED,
        actorId,
        oldValue: { resolved: false },
        newValue: { resolved: true },
      },
    });

    logger.info({ slaBreachId: id, tenantId }, "sla.breach_resolved");

    return { id, resolved: true };
  });
}

export async function checkAllBreaches(tenantId: string, actorId: string) {
  let breaches: Array<{ id: string; slaRuleId: string; itemId: string }> = [];
  const transitionMap = new Map<string, string>();

  await prisma.$transaction(async (tx) => {
    const candidates = await slaRepo.findNewBreaches(tenantId, tx);
    if (candidates.length === 0) return;

    // Build transition map from escalation_action JSON
    for (const c of candidates) {
      const action = c.escalation_action as {
        metadata?: { transitionId?: string };
      } | null;
      if (action?.metadata?.transitionId) {
        transitionMap.set(c.sla_rule_id, action.metadata.transitionId);
      }
    }

    breaches = await slaRepo.createBreaches(
      candidates.map((c) => ({ slaRuleId: c.sla_rule_id, itemId: c.item_id })),
      tx,
    );

    if (breaches.length > 0) {
      await tx.auditLog.createMany({
        data: breaches.map((b) => ({
          tenantId,
          entityType: "SLA_BREACH",
          entityId: b.id,
          action: AUDIT_ACTIONS.SLA_BREACH_DETECTED,
          actorId,
          newValue: { itemId: b.itemId, slaRuleId: b.slaRuleId },
        })),
      });
    }

    logger.info(
      { tenantId, breachCount: breaches.length },
      "sla.batch_check_completed",
    );
  });

  // Execute escalations AFTER transaction commits — each runs independently
  if (breaches.length > 0) {
    await executeEscalations(breaches, transitionMap, tenantId, actorId);
  }

  return { breachesDetected: breaches.length };
}

function serializeRule(rule: { maxDurationMs: bigint; [key: string]: any }) {
  return { ...rule, maxDurationMs: Number(rule.maxDurationMs) };
}

function serializeBreach(breach: {
  slaRule?: { maxDurationMs: bigint; [key: string]: any };
  [key: string]: any;
}) {
  if (breach.slaRule) {
    return {
      ...breach,
      slaRule: {
        ...breach.slaRule,
        maxDurationMs: Number(breach.slaRule.maxDurationMs),
      },
    };
  }
  return breach;
}
