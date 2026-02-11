import * as tenantsRepo from './tenants.repository.js';
import { TenantRole, Prisma } from '../../generated/prisma/client.js';
import prisma from '../../config/prisma.js';
import { ConflictError, NotFoundError, BusinessRuleError } from '../../shared/errors.js';
import { paginate } from '../../shared/pagination.js';
import { AUDIT_ACTIONS } from '../../shared/constants.js';

export async function listUserTenants(userId: string) {
  return tenantsRepo.findTenantsByUserId(userId);
}

export async function createTenant(data: { name: string; slug: string }, userId: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.tenant.findUnique({ where: { slug: data.slug } });
      if (existing) throw new ConflictError('SLUG_ALREADY_EXISTS');
      const tenant = await tenantsRepo.createTenantWithAdmin(data, userId, tx);
      await tx.auditLog.create({
        data: {
          tenantId: tenant.id,
          entityType: 'TENANT',
          entityId: tenant.id,
          action: AUDIT_ACTIONS.TENANT_CREATED,
          actorId: userId,
          newValue: { name: data.name, slug: data.slug },
        },
      });
      return tenant;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictError('SLUG_ALREADY_EXISTS');
    }
    throw err;
  }
}

export async function listMembers(tenantId: string, cursor?: string, limit: number = 20) {
  const results = await tenantsRepo.findMembers(tenantId, cursor, limit);
  return paginate(results, limit);
}

export async function addMemberByEmail(tenantId: string, email: string, role: TenantRole, actorId: string) {
  const normalizedEmail = email.toLowerCase();
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) throw new NotFoundError('USER_NOT_FOUND');

    const existing = await tx.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId: user.id } },
    });
    if (existing) throw new ConflictError('ALREADY_A_MEMBER');

    const membership = await tenantsRepo.addMember(tenantId, user.id, role, tx);
    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: 'MEMBERSHIP',
        entityId: membership.id,
        action: AUDIT_ACTIONS.MEMBER_ADDED,
        actorId,
        newValue: { email, userId: user.id, role },
      },
    });
    return membership;
  });
}

export async function updateMemberRole(tenantId: string, userId: string, role: TenantRole, actorId: string) {
  return prisma.$transaction(async (tx) => {
    const membership = await tx.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
    });
    if (!membership) throw new NotFoundError('MEMBERSHIP_NOT_FOUND');

    if (membership.role === 'ADMIN' && role !== 'ADMIN') {
      const adminCount = await tx.tenantMembership.count({
        where: { tenantId, role: 'ADMIN' },
      });
      if (adminCount <= 1) {
        throw new BusinessRuleError('LAST_ADMIN', 'Cannot remove the last ADMIN from a tenant');
      }
    }

    const oldRole = membership.role;

    const updated = await tx.tenantMembership.update({
      where: { tenantId_userId: { tenantId, userId } },
      data: { role },
      include: { user: { select: { id: true, email: true, displayName: true } } },
    });

    await tx.auditLog.create({
      data: {
        tenantId,
        entityType: 'MEMBERSHIP',
        entityId: membership.id,
        action: AUDIT_ACTIONS.MEMBER_ROLE_CHANGED,
        actorId,
        oldValue: { role: oldRole },
        newValue: { role },
      },
    });

    return updated;
  });
}
