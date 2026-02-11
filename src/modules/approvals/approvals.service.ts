import * as approvalsRepo from "./approvals.repository.js";
import * as itemsRepo from "../items/items.repository.js";
import {
  CreateApprovalRequestInput,
  CastVoteInput,
  CreateDelegationInput,
} from "./approvals.schema.js";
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
import {
  ApprovalStrategy,
  VoteDecision,
  TenantRole,
} from "../../generated/prisma/client.js";
import { resolveBreachesForItem } from "../sla/sla.repository.js";
import { evaluateApprovalStrategy } from "./approval-strategy.js";

export async function createApprovalRequest(
  tenantId: string,
  itemId: string,
  input: CreateApprovalRequestInput,
  actorId: string,
) {
  return prisma.$transaction(async (tx) => {
    const lockedItem = await itemsRepo.lockItemForUpdate(itemId, tenantId, tx);
    if (!lockedItem) throw new NotFoundError("ITEM_NOT_FOUND");

    const transition = await tx.workflowTransition.findFirst({
      where: { id: input.transitionId, workflow: { tenantId } },
      include: { fromState: true },
    });
    if (!transition) throw new NotFoundError("Transition not found");
    if (!transition.requiresApproval) {
      throw new BusinessRuleError(
        "APPROVAL_NOT_REQUIRED",
        "This transition does not require approval",
      );
    }

    const actorMembership = await tx.tenantMembership.findFirst({
      where: { tenantId, userId: actorId },
      select: { role: true },
    });
    if (
      !actorMembership ||
      !transition.allowedRoles.includes(actorMembership.role)
    ) {
      throw new ForbiddenError("Your role does not allow this transition");
    }

    if (lockedItem.current_state_id !== transition.fromStateId) {
      throw new BusinessRuleError(
        "INVALID_TRANSITION",
        "Item is not in the correct state for this transition",
      );
    }
    if (lockedItem.workflow_id !== transition.workflowId) {
      throw new BusinessRuleError(
        "INVALID_TRANSITION",
        "Transition does not belong to this item's workflow",
      );
    }

    const approverRoles: TenantRole[] = ["APPROVER", "ADMIN"];
    const validMembers = await tx.tenantMembership.findMany({
      where: {
        tenantId,
        userId: { in: input.assigneeIds },
        role: { in: approverRoles },
      },
      select: { userId: true },
    });
    const validUserIds = new Set(validMembers.map((m) => m.userId));
    const invalidIds = input.assigneeIds.filter((id) => !validUserIds.has(id));
    if (invalidIds.length > 0) {
      throw new BusinessRuleError(
        "INVALID_ASSIGNEES",
        `Some assignees do not have the required role for this transition: ${invalidIds.join(", ")}`,
      );
    }

    if (
      transition.approvalStrategy === "QUORUM" &&
      transition.approvalQuorum != null
    ) {
      if (input.assigneeIds.length < transition.approvalQuorum) {
        throw new BusinessRuleError(
          "INSUFFICIENT_ASSIGNEES",
          `QUORUM strategy requires at least ${transition.approvalQuorum} assignees, but only ${input.assigneeIds.length} provided`,
        );
      }
    }

    const existing = await approvalsRepo.findPendingApprovalRequest(
      itemId,
      input.transitionId,
      tx,
    );
    if (existing) {
      throw new ConflictError("APPROVAL_REQUEST_ALREADY_EXISTS");
    }

    const request = await approvalsRepo.createApprovalRequest(
      itemId,
      input.transitionId,
      input.assigneeIds,
      tx,
    );

    const assigneeNames = request.assignees.map((a) => a.user.displayName);

    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "ITEM",
        entityId: itemId,
        action: AUDIT_ACTIONS.APPROVAL_REQUESTED,
        actorId,
        newValue: {
          approvalRequestId: request.id,
          transitionId: input.transitionId,
          transitionName: transition.name,
          assignees: assigneeNames,
        },
      },
    });

    logger.info(
      {
        approvalRequestId: request.id,
        itemId,
        transitionId: input.transitionId,
        tenantId,
      },
      "approval.request_created",
    );

    return request;
  });
}

export async function listApprovalRequests(
  tenantId: string,
  itemId: string,
  userId: string,
  role: TenantRole,
  cursor?: string,
  limit?: number,
) {
  if (role === "APPROVER") {
    const item = await prisma.item.findFirst({
      where: { id: itemId, tenantId },
      select: { workflowId: true },
    });
    if (!item) throw new NotFoundError("ITEM_NOT_FOUND");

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
          AND (d.workflow_id IS NULL OR d.workflow_id = ${item.workflowId}::uuid)
        LIMIT 1
      `;
      if (delegatedAccess.length === 0) {
        throw new ForbiddenError(
          "You are not assigned to any active approval on this item",
        );
      }
    }
  }

  const results = await approvalsRepo.findApprovalRequestsForItem(
    itemId,
    tenantId,
    cursor,
    limit,
  );
  if (!limit)
    return { data: results, pagination: { cursor: null, hasMore: false } };
  return paginate(results, limit);
}

export async function castVote(
  tenantId: string,
  approvalRequestId: string,
  input: CastVoteInput,
  userId: string,
) {
  return prisma.$transaction(async (tx) => {
    const locked = await approvalsRepo.lockAndFetchApprovalRequest(
      approvalRequestId,
      tenantId,
      tx,
    );
    if (!locked) throw new NotFoundError("Approval request not found");
    if (locked.status !== "PENDING") {
      throw new BusinessRuleError(
        "ALREADY_RESOLVED",
        "This approval request has already been resolved",
      );
    }

    const existingVotes = await approvalsRepo.findVoteDecisions(
      approvalRequestId,
      tx,
    );

    let delegatedFrom: string | null = null;
    const isAssignee = locked.assignee_ids.includes(userId);

    if (!isAssignee) {
      const delegation = await approvalsRepo.findActiveDelegation(
        tenantId,
        userId,
        locked.item_workflow_id,
        locked.assignee_ids,
        tx,
      );
      if (!delegation) {
        throw new ForbiddenError(
          "You are not an assigned approver or delegated approver for this request",
        );
      }
      delegatedFrom = delegation.delegatorId;
    }

    if (existingVotes.some((v) => v.user_id === userId)) {
      throw new ConflictError("ALREADY_VOTED");
    }

    if (isAssignee) {
      const delegatedVoteForUser = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM approval_votes
        WHERE approval_request_id = ${approvalRequestId}::uuid
          AND delegated_from = ${userId}::uuid
        LIMIT 1
      `;
      if (delegatedVoteForUser.length > 0) {
        throw new ConflictError("A delegate has already voted on your behalf");
      }
    }

    if (
      delegatedFrom &&
      existingVotes.some((v) => v.user_id === delegatedFrom)
    ) {
      throw new ConflictError(
        "The assignee you are delegating for has already voted directly",
      );
    }

    if (delegatedFrom) {
      const existingDelegatedVote = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM approval_votes
        WHERE approval_request_id = ${approvalRequestId}::uuid
          AND delegated_from = ${delegatedFrom}::uuid
        LIMIT 1
      `;
      if (existingDelegatedVote.length > 0) {
        throw new ConflictError(
          "Another delegate has already voted on behalf of this assignee",
        );
      }
    }

    const vote = await approvalsRepo.createVote(
      {
        approvalRequestId,
        userId,
        delegatedFrom,
        decision: input.decision as VoteDecision,
        comment: input.comment,
      },
      tx,
    );

    const voteAction =
      input.decision === "APPROVED"
        ? AUDIT_ACTIONS.APPROVAL_VOTE_APPROVED
        : AUDIT_ACTIONS.APPROVAL_VOTE_REJECTED;
    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "ITEM",
        entityId: locked.item_id,
        action: voteAction,
        actorId: userId,
        newValue: {
          decision: input.decision,
          delegatedFrom,
          comment: input.comment,
          approvalRequestId,
          transitionName: locked.transition_name,
        },
      },
    });

    const allVotes = [
      ...existingVotes.map((v) => ({ decision: v.decision as VoteDecision })),
      { decision: input.decision as VoteDecision },
    ];
    const totalApprovers = locked.assignee_ids.length;
    const strategy = locked.approval_strategy as ApprovalStrategy;
    const quorum = locked.approval_quorum;

    const newStatus = evaluateApprovalStrategy(
      strategy,
      quorum,
      allVotes,
      totalApprovers,
    );

    logger.info(
      { approvalRequestId, userId, decision: input.decision, delegatedFrom },
      "approval.vote_cast",
    );

    if (newStatus !== "PENDING") {
      await approvalsRepo.updateApprovalRequestStatus(
        approvalRequestId,
        newStatus,
        tx,
      );

      logger.info(
        { approvalRequestId, status: newStatus, strategy, tenantId },
        "approval.resolved",
      );

      if (newStatus === "REJECTED") {
        // Auto-transition to rejectToState if configured
        let autoTransitioned = false;
        let fromState: { id: string; name: string } | null = null;
        let toState: { id: string; name: string } | null = null;

        const ar = await tx.approvalRequest.findUnique({
          where: { id: approvalRequestId },
          select: { itemId: true, transitionId: true },
        });

        if (ar) {
          const transition = await tx.workflowTransition.findUnique({
            where: { id: ar.transitionId },
            include: {
              fromState: { select: { id: true, name: true, stateType: true } },
              rejectToState: {
                select: { id: true, name: true, stateType: true },
              },
            },
          });

          if (transition?.rejectToState) {
            const lockedItem = await itemsRepo.lockItemForUpdate(
              ar.itemId,
              tenantId,
              tx,
            );
            if (
              lockedItem &&
              lockedItem.current_state_id === transition.fromStateId
            ) {
              const updateCount = await itemsRepo.updateItemState(
                ar.itemId,
                tenantId,
                lockedItem.version,
                transition.rejectToState.id,
                tx,
              );
              if (updateCount === 0) {
                logger.warn(
                  { itemId: ar.itemId, tenantId },
                  "approval.reject_auto_transition.version_mismatch",
                );
              } else {
                await tx.approvalRequest.update({
                  where: { id: approvalRequestId },
                  data: { status: "CONSUMED" },
                });

                await resolveBreachesForItem(ar.itemId, tx);

                autoTransitioned = true;
                fromState = {
                  id: transition.fromState.id,
                  name: transition.fromState.name,
                };
                toState = {
                  id: transition.rejectToState.id,
                  name: transition.rejectToState.name,
                };

                logger.info(
                  {
                    itemId: ar.itemId,
                    tenantId,
                    fromState: fromState.name,
                    toState: toState.name,
                  },
                  "approval.reject_auto_transition.completed",
                );
              }
            } else if (lockedItem) {
              logger.warn(
                {
                  itemId: ar.itemId,
                  tenantId,
                  expectedState: transition.fromStateId,
                  actualState: lockedItem.current_state_id,
                },
                "approval.reject_auto_transition.state_mismatch",
              );
            } else {
              logger.warn(
                { itemId: ar.itemId, tenantId },
                "approval.reject_auto_transition.item_not_found",
              );
            }
          }
        }

        // Single audit entry for denial + optional auto-transition
        await tx.auditLog.create({
          data: {
            tenantId,
            entityType: "ITEM",
            entityId: locked.item_id,
            action: AUDIT_ACTIONS.APPROVAL_DENIED,
            actorId: userId,
            oldValue: autoTransitioned
              ? { stateId: fromState!.id, stateName: fromState!.name }
              : undefined,
            newValue: {
              status: newStatus,
              approvalRequestId,
              transitionName: locked.transition_name,
              ...(autoTransitioned && {
                stateId: toState!.id,
                stateName: toState!.name,
              }),
            },
            metadata: autoTransitioned ? { autoExecuted: true } : undefined,
          },
        });
      }

      if (newStatus === "APPROVED") {
        const ar = await tx.approvalRequest.findUnique({
          where: { id: approvalRequestId },
          select: { itemId: true, transitionId: true },
        });

        if (ar) {
          const transition = await tx.workflowTransition.findUnique({
            where: { id: ar.transitionId },
            include: {
              fromState: { select: { id: true, name: true, stateType: true } },
              toState: { select: { id: true, name: true, stateType: true } },
            },
          });

          if (transition) {
            const lockedItem = await itemsRepo.lockItemForUpdate(
              ar.itemId,
              tenantId,
              tx,
            );
            if (
              lockedItem &&
              lockedItem.current_state_id === transition.fromStateId
            ) {
              const updateCount = await itemsRepo.updateItemState(
                ar.itemId,
                tenantId,
                lockedItem.version,
                transition.toStateId,
                tx,
              );
              if (updateCount === 0) {
                logger.warn(
                  { itemId: ar.itemId, tenantId },
                  "approval.auto_transition.version_mismatch",
                );
              } else {
                await tx.approvalRequest.update({
                  where: { id: approvalRequestId },
                  data: { status: "CONSUMED" },
                });

                await resolveBreachesForItem(ar.itemId, tx);

                await tx.auditLog.create({
                  data: {
                    tenantId,
                    entityType: "ITEM",
                    entityId: ar.itemId,
                    action: AUDIT_ACTIONS.APPROVAL_FULFILLED,
                    actorId: userId,
                    newValue: {
                      status: newStatus,
                      approvalRequestId,
                      transitionName: locked.transition_name,
                    },
                  },
                });

                await tx.auditLog.create({
                  data: {
                    tenantId,
                    entityType: "ITEM",
                    entityId: ar.itemId,
                    action: AUDIT_ACTIONS.ITEM_APPROVED,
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
                      autoExecuted: true,
                    },
                  },
                });

                logger.info(
                  {
                    itemId: ar.itemId,
                    tenantId,
                    fromState: transition.fromState.name,
                    toState: transition.toState.name,
                  },
                  "approval.auto_transition.completed",
                );
              }
            } else if (lockedItem) {
              logger.warn(
                {
                  itemId: ar.itemId,
                  tenantId,
                  expectedState: transition.fromStateId,
                  actualState: lockedItem.current_state_id,
                },
                "approval.auto_transition.state_mismatch",
              );
            } else {
              logger.warn(
                { itemId: ar.itemId, tenantId },
                "approval.auto_transition.item_not_found",
              );
            }
          } else {
            logger.warn(
              { transitionId: ar.transitionId, approvalRequestId },
              "approval.auto_transition.transition_not_found",
            );
          }
        } else {
          logger.warn(
            { approvalRequestId },
            "approval.auto_transition.request_not_found",
          );
        }

        // If auto-transition didn't consume the approval, log it as fulfilled but pending manual execution
        const finalAr = await tx.approvalRequest.findUnique({
          where: { id: approvalRequestId },
          select: { status: true },
        });
        if (finalAr && finalAr.status === "APPROVED") {
          await tx.auditLog.create({
            data: {
              tenantId,
              entityType: "ITEM",
              entityId: locked.item_id,
              action: AUDIT_ACTIONS.APPROVAL_FULFILLED,
              actorId: userId,
              newValue: {
                status: newStatus,
                approvalRequestId,
                transitionName: locked.transition_name,
                autoTransitioned: false,
              },
            },
          });
        }
      }
    }

    return vote;
  });
}

export async function createDelegation(
  tenantId: string,
  input: CreateDelegationInput,
  delegatorId: string,
  delegatorRole?: TenantRole,
) {
  if (input.delegateId === delegatorId) {
    throw new BusinessRuleError(
      "CANNOT_DELEGATE_TO_SELF",
      "Cannot delegate to yourself",
    );
  }

  return prisma.$transaction(async (tx) => {
    if (!(delegatorRole === "APPROVER" || delegatorRole === "ADMIN")) {
      const memberships = await tx.$queryRaw<
        Array<{ user_id: string; role: string }>
      >`
        SELECT user_id, role FROM tenant_memberships
        WHERE tenant_id = ${tenantId}::uuid
          AND (user_id = ${delegatorId}::uuid OR user_id = ${input.delegateId}::uuid)
      `;
      const delegatorMembership = memberships.find(
        (m) => m.user_id === delegatorId,
      );
      const delegateMembership = memberships.find(
        (m) => m.user_id === input.delegateId,
      );
      if (
        !delegatorMembership ||
        (delegatorMembership.role !== "APPROVER" &&
          delegatorMembership.role !== "ADMIN")
      ) {
        throw new ForbiddenError("Only APPROVER or ADMIN can delegate");
      }
      if (!delegateMembership) throw new NotFoundError("DELEGATE_NOT_FOUND");
    } else {
      const delegateMembership = await tx.tenantMembership.findUnique({
        where: { tenantId_userId: { tenantId, userId: input.delegateId } },
      });
      if (!delegateMembership) throw new NotFoundError("DELEGATE_NOT_FOUND");
    }

    if (input.workflowId) {
      const workflow = await tx.workflow.findFirst({
        where: { id: input.workflowId, tenantId },
        select: { id: true },
      });
      if (!workflow) throw new NotFoundError("WORKFLOW_NOT_FOUND");
    }

    const existingDelegation = await tx.approvalDelegation.findFirst({
      where: {
        tenantId,
        delegatorId,
        delegateId: input.delegateId,
        workflowId: input.workflowId || null,
        isActive: true,
      },
    });
    if (existingDelegation)
      throw new ConflictError(
        "An active delegation with these parameters already exists",
      );

    // Prevent circular delegations (A->B when B->A already exists)
    const reverseDelegation = await tx.approvalDelegation.findFirst({
      where: {
        tenantId,
        delegatorId: input.delegateId,
        delegateId: delegatorId,
        isActive: true,
        ...(input.workflowId
          ? { OR: [{ workflowId: input.workflowId }, { workflowId: null }] }
          : {}),
      },
    });
    if (reverseDelegation) {
      throw new BusinessRuleError(
        "CIRCULAR_DELEGATION",
        "This would create a circular delegation",
      );
    }

    const delegation = await approvalsRepo.createDelegation(
      {
        tenantId,
        delegatorId,
        delegateId: input.delegateId,
        workflowId: input.workflowId || null,
        validUntil: input.validUntil ? new Date(input.validUntil) : null,
      },
      tx,
    );

    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "DELEGATION",
        entityId: delegation.id,
        action: AUDIT_ACTIONS.DELEGATION_CREATED,
        actorId: delegatorId,
        newValue: {
          delegateId: input.delegateId,
          workflowId: input.workflowId,
        },
      },
    });

    return delegation;
  });
}

export async function listDelegations(
  tenantId: string,
  userId: string,
  direction: "given" | "received",
  isActive?: boolean,
  cursor?: string,
  limit?: number,
) {
  const results = await approvalsRepo.findDelegationsForUser(
    tenantId,
    userId,
    direction,
    isActive,
    cursor,
    limit,
  );
  if (!limit)
    return { data: results, pagination: { cursor: null, hasMore: false } };
  return paginate(results, limit);
}

export async function revokeDelegation(
  tenantId: string,
  delegationId: string,
  actorId: string,
) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{ id: string; delegator_id: string; is_active: boolean }>
    >`
      SELECT id, delegator_id, is_active FROM approval_delegations
      WHERE id = ${delegationId}::uuid AND tenant_id = ${tenantId}::uuid
      FOR UPDATE
    `;
    const delegation = rows[0];
    if (!delegation) throw new NotFoundError("Delegation not found");
    if (delegation.delegator_id !== actorId)
      throw new ForbiddenError(
        "Only the delegator can revoke their delegation",
      );
    if (!delegation.is_active)
      throw new ConflictError("Delegation is already revoked");

    await tx.approvalDelegation.update({
      where: { id: delegationId },
      data: { isActive: false },
    });

    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: "DELEGATION",
        entityId: delegationId,
        action: AUDIT_ACTIONS.DELEGATION_REVOKED,
        actorId,
      },
    });

    return { id: delegationId, isActive: false };
  });
}
