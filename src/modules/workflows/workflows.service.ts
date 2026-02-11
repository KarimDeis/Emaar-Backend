import * as workflowsRepo from "./workflows.repository.js";
import { validateWorkflowDefinition } from "./workflow-validator.js";
import { CreateWorkflowInput } from "./workflows.schema.js";
import {
  StateType,
  ApprovalStrategy,
  TenantRole,
  Prisma,
} from "../../generated/prisma/client.js";
import prisma from "../../config/prisma.js";
import { logger } from "../../config/logger.config.js";
import {
  BusinessRuleError,
  NotFoundError,
  ConflictError,
} from "../../shared/errors.js";
import { paginate } from "../../shared/pagination.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";

export async function createWorkflow(
  tenantId: string,
  input: CreateWorkflowInput,
  actorId: string,
) {
  const validation = validateWorkflowDefinition(input);
  if (!validation.valid) {
    throw new BusinessRuleError(
      "INVALID_WORKFLOW",
      "Workflow validation failed",
      validation.errors,
    );
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const workflow = await workflowsRepo.createWorkflow(
        tenantId,
        input.name,
        input.states.map((s) => ({
          ...s,
          stateType: s.stateType as StateType,
        })),
        input.transitions.map((t) => ({
          ...t,
          approvalStrategy: t.approvalStrategy as ApprovalStrategy | undefined,
          allowedRoles: t.allowedRoles as TenantRole[] | undefined,
        })),
        tx,
      );

      if (!workflow) throw new Error("Failed to create workflow");

      await tx.auditLog.create({
        data: {
          tenantId,
          entityType: "WORKFLOW",
          entityId: workflow.id,
          action: AUDIT_ACTIONS.WORKFLOW_CREATED,
          actorId,
          newValue: {
            name: input.name,
            statesCount: input.states.length,
            transitionsCount: input.transitions.length,
          },
        },
      });

      logger.info(
        { workflowId: workflow.id, name: input.name, tenantId },
        "workflow.created",
      );

      return workflow;
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new ConflictError("WORKFLOW_NAME_EXISTS");
    }
    throw err;
  }
}

export async function getWorkflow(tenantId: string, id: string) {
  const workflow = await workflowsRepo.findWorkflowById(id, tenantId);
  if (!workflow) throw new NotFoundError("WORKFLOW_NOT_FOUND");
  return workflow;
}

export async function listWorkflows(
  tenantId: string,
  filters: { active?: boolean; cursor?: string; limit?: number },
) {
  const limit = filters.limit || 20;
  const results = await workflowsRepo.findWorkflows(tenantId, {
    ...filters,
    limit,
  });
  return paginate(results, limit);
}

export async function updateWorkflow(
  tenantId: string,
  id: string,
  input: CreateWorkflowInput,
  actorId: string,
) {
  const validation = validateWorkflowDefinition(input);
  if (!validation.valid) {
    throw new BusinessRuleError(
      "INVALID_WORKFLOW",
      "Workflow validation failed",
      validation.errors,
    );
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{ id: string; name: string; version: number; group_id: string }>
      >`
        SELECT id, name, version, group_id FROM workflows
        WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid
        FOR UPDATE
      `;
      const existing = lockedRows[0];
      if (!existing) throw new NotFoundError("WORKFLOW_NOT_FOUND");

      await workflowsRepo.deactivateWorkflow(existing.id, tenantId, tx);

      const newWorkflow = await workflowsRepo.createWorkflowVersion(
        tenantId,
        input.name,
        existing.version + 1,
        existing.group_id,
        input.states.map((s) => ({
          ...s,
          stateType: s.stateType as StateType,
        })),
        input.transitions.map((t) => ({
          ...t,
          approvalStrategy: t.approvalStrategy as ApprovalStrategy | undefined,
          allowedRoles: t.allowedRoles as TenantRole[] | undefined,
        })),
        tx,
      );

      if (!newWorkflow) throw new Error("Failed to create workflow version");

      await tx.auditLog.create({
        data: {
          tenantId,
          entityType: "WORKFLOW",
          entityId: newWorkflow.id,
          action: AUDIT_ACTIONS.WORKFLOW_UPDATED,
          actorId,
          oldValue: { id: existing.id, version: existing.version },
          newValue: { id: newWorkflow.id, version: existing.version + 1 },
        },
      });

      logger.info(
        {
          workflowId: newWorkflow.id,
          oldVersion: existing.version,
          newVersion: existing.version + 1,
          tenantId,
        },
        "workflow.versioned",
      );

      return newWorkflow;
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new ConflictError(
        "A workflow version with this name already exists",
      );
    }
    throw err;
  }
}

export async function getWorkflowVersions(tenantId: string, id: string) {
  const workflow = await workflowsRepo.findWorkflowById(id, tenantId);
  if (!workflow) throw new NotFoundError("WORKFLOW_NOT_FOUND");
  return workflowsRepo.findWorkflowVersions(tenantId, workflow.groupId);
}
