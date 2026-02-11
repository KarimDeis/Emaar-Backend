import prisma from '../../config/prisma.js';
import { buildCursorFilter } from '../../shared/pagination.js';

interface AuditLogRow {
  id: string;
  tenant_id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  actor_id: string;
  old_value: any;
  new_value: any;
  metadata: any;
  created_at: Date;
  actor_u_id: string | null;
  actor_display_name: string | null;
  actor_email: string | null;
}

function mapAuditLogRow(row: AuditLogRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    action: row.action,
    actorId: row.actor_id,
    oldValue: row.old_value,
    newValue: row.new_value,
    metadata: row.metadata,
    createdAt: row.created_at,
    actor: row.actor_u_id ? {
      id: row.actor_u_id,
      displayName: row.actor_display_name!,
      email: row.actor_email!,
    } : null,
  };
}

export async function findAuditLogs(
  tenantId: string,
  filters: { entityType?: string; entityId?: string; actorId?: string; action?: string; from?: string; to?: string; cursor?: string; limit: number }
) {
  const entityType = filters.entityType || null;
  const entityId = filters.entityId || null;
  const actorId = filters.actorId || null;
  const action = filters.action || null;
  const fromDate = filters.from ? new Date(filters.from) : null;
  const toDate = filters.to ? new Date(filters.to) : null;
  const cursorClause = buildCursorFilter(filters.cursor, 'a');

  const rows = await prisma.$queryRaw<AuditLogRow[]>`
    SELECT
      a.id, a.tenant_id, a.entity_type, a.entity_id, a.action,
      a.actor_id, a.old_value, a.new_value, a.metadata, a.created_at,
      u.id AS actor_u_id, u.display_name AS actor_display_name, u.email AS actor_email
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.tenant_id = ${tenantId}::uuid
      AND (${entityType}::text IS NULL OR a.entity_type = ${entityType})
      AND (${entityId}::uuid IS NULL OR a.entity_id = ${entityId}::uuid)
      AND (${actorId}::uuid IS NULL OR a.actor_id = ${actorId}::uuid)
      AND (${action}::text IS NULL OR a.action = ${action})
      AND (${fromDate}::timestamptz IS NULL OR a.created_at >= ${fromDate}::timestamptz)
      AND (${toDate}::timestamptz IS NULL OR a.created_at <= ${toDate}::timestamptz)
      AND ${cursorClause}
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT ${filters.limit + 1}
  `;

  return rows.map(mapAuditLogRow);
}

export async function findItemAuditLogs(
  tenantId: string,
  itemId: string,
  options: { cursor?: string; limit: number } = { limit: 50 }
) {
  const cursorClause = buildCursorFilter(options.cursor, 'a');

  const rows = await prisma.$queryRaw<AuditLogRow[]>`
    SELECT
      a.id, a.tenant_id, a.entity_type, a.entity_id, a.action,
      a.actor_id, a.old_value, a.new_value, a.metadata, a.created_at,
      u.id AS actor_u_id, u.display_name AS actor_display_name, u.email AS actor_email
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.tenant_id = ${tenantId}::uuid
      AND a.entity_type = 'ITEM'
      AND a.entity_id = ${itemId}::uuid
      AND ${cursorClause}
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT ${options.limit + 1}
  `;

  return rows.map(mapAuditLogRow);
}
