import { TenantRole } from '../../generated/prisma/client.js';
import prisma from '../../config/prisma.js';
import { db, type TxClient } from '../../shared/db.js';
import { buildCursorFilter } from '../../shared/pagination.js';

export async function findTenantsByUserId(userId: string) {
  return prisma.tenant.findMany({
    where: { memberships: { some: { userId } } },
    include: { memberships: { where: { userId }, select: { role: true } } },
  });
}

export async function createTenantWithAdmin(data: { name: string; slug: string }, userId: string, tx?: TxClient) {
  const c = db(tx);
  const tenant = await c.tenant.create({ data: { name: data.name, slug: data.slug } });
  await c.tenantMembership.create({
    data: { tenantId: tenant.id, userId, role: 'ADMIN' },
  });
  return tenant;
}

interface MemberRow {
  id: string; tenant_id: string; user_id: string; role: string;
  created_at: Date; updated_at: Date;
  u_id: string; u_email: string; u_display_name: string;
}

function mapMemberRow(row: MemberRow) {
  return {
    id: row.id, tenantId: row.tenant_id, userId: row.user_id,
    role: row.role, createdAt: row.created_at, updatedAt: row.updated_at,
    user: { id: row.u_id, email: row.u_email, displayName: row.u_display_name },
  };
}

export async function findMembers(tenantId: string, cursor?: string, limit: number = 20) {
  const cursorClause = buildCursorFilter(cursor, 'tm');

  const rows = await prisma.$queryRaw<MemberRow[]>`
    SELECT
      tm.id, tm.tenant_id, tm.user_id, tm.role, tm.created_at, tm.updated_at,
      u.id AS u_id, u.email AS u_email, u.display_name AS u_display_name
    FROM tenant_memberships tm
    JOIN users u ON u.id = tm.user_id
    WHERE tm.tenant_id = ${tenantId}::uuid
      AND ${cursorClause}
    ORDER BY tm.created_at DESC, tm.id DESC
    LIMIT ${limit + 1}
  `;

  return rows.map(mapMemberRow);
}

export async function findAllTenantIds(): Promise<string[]> {
  const tenants = await prisma.tenant.findMany({
    select: { id: true },
    take: 10_000,
    orderBy: { id: 'asc' },
  });
  return tenants.map(t => t.id);
}

export async function addMember(tenantId: string, userId: string, role: TenantRole, tx?: TxClient) {
  return db(tx).tenantMembership.create({
    data: { tenantId, userId, role },
    include: { user: { select: { id: true, email: true, displayName: true } } },
  });
}
