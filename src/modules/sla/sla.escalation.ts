import prisma from "../../config/prisma.js";
import { logger } from "../../config/logger.config.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { Prisma } from "../../generated/prisma/client.js";

interface BreachRecord {
  id: string;
  slaRuleId: string;
  itemId: string;
}

interface EscalationResult {
  item_id: string;
  breach_id: string;
  sla_rule_id: string;
  transition_id: string;
  from_state_id: string;
  to_state_id: string;
}

export async function executeEscalations(
  breaches: BreachRecord[],
  transitionMap: Map<string, string>,
  tenantId: string,
  actorId: string,
): Promise<void> {
  const actionable = breaches
    .map((b) => ({ breach: b, transitionId: transitionMap.get(b.slaRuleId) }))
    .filter(
      (e): e is { breach: BreachRecord; transitionId: string } =>
        !!e.transitionId,
    );

  if (actionable.length === 0) return;

  await prisma.$transaction(async (tx) => {
    const itemIds = [...new Set(actionable.map((e) => e.breach.itemId))];
    const lockedItems = await tx.$queryRaw<
      Array<{ id: string; version: number; current_state_id: string }>
    >`
      SELECT id, version, current_state_id
      FROM items
      WHERE id = ANY(${itemIds}::uuid[]) AND tenant_id = ${tenantId}::uuid
      ORDER BY id
      FOR UPDATE
    `;
    const lockedSet = new Set(lockedItems.map((i) => i.id));

    // Log items not found
    for (const id of itemIds) {
      if (!lockedSet.has(id)) {
        logger.warn({ itemId: id }, "sla.escalation.item_not_found");
      }
    }

    // Filter to breaches whose items were actually locked
    const candidates = actionable.filter((e) => lockedSet.has(e.breach.itemId));
    if (candidates.length === 0) return;
    const values = candidates.map(
      (e) =>
        Prisma.sql`(${e.breach.id}::uuid, ${e.breach.itemId}::uuid, ${e.transitionId}::uuid, ${e.breach.slaRuleId}::uuid)`,
    );

    const updated = await tx.$queryRaw<EscalationResult[]>`
      UPDATE items i
      SET
        current_state_id = wt.to_state_id,
        version = i.version + 1,
        state_entered_at = NOW(),
        updated_at = NOW()
      FROM (VALUES ${Prisma.join(values)}) AS b(breach_id, item_id, transition_id, sla_rule_id)
      JOIN workflow_transitions wt ON wt.id = b.transition_id
      JOIN workflows w ON w.id = wt.workflow_id AND w.tenant_id = ${tenantId}::uuid
      WHERE i.id = b.item_id
        AND i.tenant_id = ${tenantId}::uuid
        AND i.current_state_id = wt.from_state_id
      RETURNING
        i.id           AS item_id,
        b.breach_id    AS breach_id,
        b.sla_rule_id  AS sla_rule_id,
        wt.id          AS transition_id,
        wt.from_state_id,
        wt.to_state_id
    `;

    const updatedItemIds = new Set(updated.map((r) => r.item_id));
    for (const e of candidates) {
      if (!updatedItemIds.has(e.breach.itemId)) {
        const item = lockedItems.find((i) => i.id === e.breach.itemId);
        logger.info(
          {
            breachId: e.breach.id,
            itemId: e.breach.itemId,
            currentStateId: item?.current_state_id,
          },
          "sla.escalation.state_mismatch_skipped",
        );
      }
    }

    if (updated.length === 0) return;

    const resolvedItemIds = [...updatedItemIds];
    await tx.$queryRaw`
      UPDATE sla_breaches
      SET resolved = true
      WHERE item_id = ANY(${resolvedItemIds}::uuid[]) AND resolved = false
    `;

    await tx.auditLog.createMany({
      data: updated.map((r) => ({
        tenantId,
        entityType: "ITEM",
        entityId: r.item_id,
        action: AUDIT_ACTIONS.SLA_ESCALATION_AUTO_TRANSITION,
        actorId,
        newValue: {
          breachId: r.breach_id,
          slaRuleId: r.sla_rule_id,
          transitionId: r.transition_id,
          fromStateId: r.from_state_id,
          toStateId: r.to_state_id,
        },
      })),
    });

    logger.info(
      { tenantId, attempted: candidates.length, transitioned: updated.length },
      "sla.escalation.batch_completed",
    );
  });
}
