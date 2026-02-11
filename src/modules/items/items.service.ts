import * as itemsRepo from "./items.repository.js";
import {
  CreateItemInput,
  TransitionItemInput,
  ListItemsQuery,
} from "./items.schema.js";
import { TenantRole } from "../../generated/prisma/client.js";
import { resolveBreachesForItem } from "../sla/sla.repository.js";
import prisma from "../../config/prisma.js";
import { logger } from "../../config/logger.config.js";
import {
  NotFoundError,
  ConflictError,
  ForbiddenError,
  BusinessRuleError,
} from "../../shared/errors.js";
import { paginate } from "../../shared/pagination.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";

function resolveTransitionAuditAction(transition: {
  name: string;
  requiresApproval: boolean;
  toState: { stateType: string };
}): string {
  const name = transition.name.toLowerCase();

  if (name.includes("submit")) return AUDIT_ACTIONS.ITEM_SUBMITTED;
  if (transition.requiresApproval && name.includes("approv"))
    return AUDIT_ACTIONS.ITEM_APPROVED;
  if (
    name.includes("reject") ||
    name.includes("deny") ||
    name.includes("decline")
  )
    return AUDIT_ACTIONS.ITEM_REJECTED;

  if (transition.toState.stateType === "TERMINAL") {
    if (name.includes("approv")) return AUDIT_ACTIONS.ITEM_APPROVED;
    if (name.includes("reject")) return AUDIT_ACTIONS.ITEM_REJECTED;
  }

  return AUDIT_ACTIONS.STATE_TRANSITION;
}

export async function createItem(
  tenantId: string,
  input: CreateItemInput,
  userId: string,
) {
  return prisma.$transaction(async (tx) => {
    const workflow = await tx.workflow.findFirst({
      where: { id: input.workflowId, tenantId },
      include: { states: { orderBy: { position: "asc" } } },
    });
    if (!workflow) throw new NotFoundError("WORKFLOW_NOT_FOUND");
    if (!workflow.isActive)
      throw new BusinessRuleError(
        "WORKFLOW_NOT_ACTIVE",
        "Workflow is not active",
      );

    const initialState = workflow.states.find((s) => s.stateType === "INITIAL");
    if (!initialState)
      throw new BusinessRuleError(
        "INVALID_WORKFLOW",
        "Workflow has no initial state",
      );

    const item = await itemsRepo.createItem(
      {
        tenantId,
        workflowId: workflow.id,
        currentStateId: initialState.id,
        title: input.title,
        description: input.description || "",
        createdBy: userId,
      },
      tx,
    );

    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "ITEM",
        entityId: item.id,
        action: AUDIT_ACTIONS.ITEM_CREATED,
        actorId: userId,
        newValue: {
          title: input.title,
          workflowId: workflow.id,
          stateId: initialState.id,
          stateName: initialState.name,
        },
      },
    });

    logger.info(
      { itemId: item.id, workflowId: workflow.id, tenantId, userId },
      "item.created",
    );

    return item;
  });
}

async function buildTransitionsWithApprovalStatus(
  itemId: string,
  workflowId: string,
  currentStateId: string,
  tenantId: string,
  userRole: TenantRole,
  includeRejected: boolean = false,
) {
  const transitions = await itemsRepo.findTransitionsWithApprovalStatus(
    workflowId,
    currentStateId,
    itemId,
    tenantId,
  );
  const roleFiltered = transitions.filter((t) =>
    t.allowedRoles.includes(userRole),
  );

  return roleFiltered.map((t) => {
    let approvalStatus: string = "not_required";
    if (t.requiresApproval) {
      const status = t.arStatus;
      if (!status || (!includeRejected && status === "REJECTED")) {
        approvalStatus = "needs_request";
      } else if (status === "PENDING") approvalStatus = "pending";
      else if (status === "APPROVED") approvalStatus = "approved";
      else if (status === "REJECTED") approvalStatus = "rejected";
    }
    return { ...t, approvalStatus };
  });
}

async function enforceApproverAccess(
  itemId: string,
  tenantId: string,
  workflowId: string,
  userId: string,
) {
  const assignment = await prisma.approvalAssignee.findFirst({
    where: {
      userId,
      approvalRequest: { itemId, status: "PENDING", item: { tenantId } },
    },
  });
  if (!assignment) {
    const delegatedAccess = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT d.id FROM approval_delegations d
      JOIN approval_assignees aa ON aa.user_id = d.delegator_id
      JOIN approval_requests ar ON ar.id = aa.approval_request_id
      WHERE ar.item_id = ${itemId}::uuid
        AND ar.status = 'PENDING'
        AND d.tenant_id = ${tenantId}::uuid
        AND d.delegate_id = ${userId}::uuid
        AND d.is_active = true
        AND d.valid_from <= NOW()
        AND (d.valid_until IS NULL OR d.valid_until >= NOW())
        AND (d.workflow_id IS NULL OR d.workflow_id = ${workflowId}::uuid)
      LIMIT 1
    `;
    if (delegatedAccess.length === 0) {
      throw new ForbiddenError(
        "You are not assigned to any active approval on this item",
      );
    }
  }
}

export async function getItem(
  tenantId: string,
  id: string,
  userRole: TenantRole,
  userId: string,
) {
  const item = await itemsRepo.findItemById(id, tenantId);
  if (!item) throw new NotFoundError("ITEM_NOT_FOUND");

  if (userRole === "APPROVER") {
    await enforceApproverAccess(id, tenantId, item.workflowId, userId);
  }

  const availableTransitions = await buildTransitionsWithApprovalStatus(
    id,
    item.workflowId,
    item.currentStateId,
    tenantId,
    userRole,
  );

  return { ...item, availableTransitions };
}

export async function listItems(
  tenantId: string,
  filters: ListItemsQuery,
  userId: string,
  role: TenantRole,
) {
  const limit = filters.limit || 20;
  const assignedTo = role === "APPROVER" ? userId : undefined;
  const results = await itemsRepo.findItems(tenantId, {
    ...filters,
    assignedTo,
    limit,
  });
  return paginate(results, limit);
}

export async function listMyItems(
  userId: string,
  filters: { cursor?: string; limit?: number },
) {
  const limit = filters.limit || 20;
  const results = await itemsRepo.findMyItems(userId, {
    cursor: filters.cursor,
    limit,
  });
  return paginate(results, limit);
}

export async function transitionItem(
  tenantId: string,
  itemId: string,
  input: TransitionItemInput,
  userId: string,
  userRole: TenantRole,
) {
  return prisma.$transaction(async (tx) => {
    const locked = await itemsRepo.lockItemForUpdate(itemId, tenantId, tx);
    if (!locked) throw new NotFoundError("ITEM_NOT_FOUND");

    if (locked.version !== input.version) {
      throw new ConflictError(
        "Item was modified by another request. Please refresh and retry.",
      );
    }

    const transition = await itemsRepo.findTransitionById(
      input.transitionId,
      tenantId,
      tx,
    );
    if (!transition)
      throw new BusinessRuleError("INVALID_TRANSITION", "Transition not found");
    if (transition.fromStateId !== locked.current_state_id) {
      throw new BusinessRuleError(
        "INVALID_TRANSITION",
        "Transition is not valid from the current state",
      );
    }
    if (transition.workflowId !== locked.workflow_id) {
      throw new BusinessRuleError(
        "INVALID_TRANSITION",
        "Transition does not belong to this workflow",
      );
    }
    if (!transition.allowedRoles.includes(userRole)) {
      throw new ForbiddenError("Your role does not allow this transition");
    }

    if (transition.requiresApproval) {
      const approvalRequest = await tx.approvalRequest.findFirst({
        where: {
          itemId,
          transitionId: input.transitionId,
          status: { in: ["PENDING", "APPROVED", "REJECTED"] },
        },
        orderBy: { createdAt: "desc" },
      });

      if (!approvalRequest) {
        throw new BusinessRuleError(
          "APPROVAL_REQUIRED",
          "This transition requires approval. Create an approval request first.",
        );
      }
      if (approvalRequest.status === "PENDING") {
        throw new BusinessRuleError(
          "APPROVAL_PENDING",
          "Approval is still pending.",
        );
      }
      if (approvalRequest.status === "REJECTED") {
        throw new BusinessRuleError(
          "APPROVAL_REJECTED",
          "Approval was rejected.",
        );
      }
      await tx.approvalRequest.update({
        where: { id: approvalRequest.id },
        data: { status: "CONSUMED" },
      });
    }

    const updateCount = await itemsRepo.updateItemState(
      itemId,
      tenantId,
      input.version,
      transition.toStateId,
      tx,
    );
    if (updateCount === 0) {
      throw new ConflictError(
        "Item was modified by another request. Please refresh and retry.",
      );
    }

    await resolveBreachesForItem(itemId, tx);

    const auditAction = resolveTransitionAuditAction(transition);
    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "ITEM",
        entityId: itemId,
        action: auditAction,
        actorId: userId,
        oldValue: {
          stateId: transition.fromState.id,
          stateName: transition.fromState.name,
        },
        newValue: {
          stateId: transition.toState.id,
          stateName: transition.toState.name,
        },
        metadata: {
          transitionId: transition.id,
          transitionName: transition.name,
        },
      },
    });

    logger.info(
      {
        itemId,
        tenantId,
        userId,
        fromState: transition.fromState.name,
        toState: transition.toState.name,
        transitionName: transition.name,
      },
      "item.transitioned",
    );

    const snapshot = await itemsRepo.findItemSnapshot(itemId, tenantId, tx);
    if (!snapshot) throw new Error("Item not found after state update");
    return snapshot;
  });
}

export async function getAvailableTransitions(
  tenantId: string,
  itemId: string,
  userRole: TenantRole,
  userId: string,
) {
  const item = await itemsRepo.findItemById(itemId, tenantId);
  if (!item) throw new NotFoundError("ITEM_NOT_FOUND");

  if (userRole === "APPROVER") {
    await enforceApproverAccess(itemId, tenantId, item.workflowId, userId);
  }

  return buildTransitionsWithApprovalStatus(
    itemId,
    item.workflowId,
    item.currentStateId,
    tenantId,
    userRole,
    true,
  );
}
