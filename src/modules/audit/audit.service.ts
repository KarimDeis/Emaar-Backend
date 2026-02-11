import * as auditRepo from './audit.repository.js';
import { ListAuditLogsQuery } from './audit.schema.js';
import { paginate } from '../../shared/pagination.js';

export async function listAuditLogs(tenantId: string, filters: ListAuditLogsQuery) {
  const limit = filters.limit || 50;
  const results = await auditRepo.findAuditLogs(tenantId, { ...filters, limit });
  return paginate(results, limit);
}

export async function getItemAuditLogs(tenantId: string, itemId: string, options?: { cursor?: string; limit?: number }) {
  const limit = options?.limit || 50;
  const results = await auditRepo.findItemAuditLogs(tenantId, itemId, { cursor: options?.cursor, limit });
  return paginate(results, limit);
}
