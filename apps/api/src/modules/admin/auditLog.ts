import { Router } from 'express';
import { z } from 'zod';
import {
  AUDIT_LOG_PAGE_SIZE,
  auditLogPageSchema,
  auditLogQuerySchema,
  userRoleSchema,
} from '@wonwoo/shared';
import { userClient } from '../../db/userClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { requireRole } from '../../middleware/auth.js';

// Audit log viewer (feature-spec §26, owner only). Read as the caller: RLS lets only owners read
// audit_log, so the role check here and the policy agree.
export const adminAuditLogRouter = Router();

const rowSchema = z.object({
  id: z.number().int(),
  created_at: z.string(),
  actor_id: z.string().nullable(),
  actor_role: userRoleSchema.nullable(),
  action: z.string(),
  entity: z.string(),
  entity_id: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
});

adminAuditLogRouter.get('/admin/audit-log', requireRole('owner'), async (req, res) => {
  const query = parseRequest(auditLogQuerySchema, req.query);
  const db = userClient(req);
  const from = (query.page - 1) * AUDIT_LOG_PAGE_SIZE;

  let builder = db
    .from('audit_log')
    .select('id, created_at, actor_id, actor_role, action, entity, entity_id, before, after', {
      count: 'exact',
    })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, from + AUDIT_LOG_PAGE_SIZE - 1);
  if (query.action) {
    // The schema allows only lower-case letters, `_` and one dot, so this cannot widen the pattern.
    builder = query.action.endsWith('.')
      ? builder.like('action', `${query.action}%`)
      : builder.eq('action', query.action);
  }
  const { data, error, count } = await builder;
  if (error?.code === 'PGRST103') {
    res.json(
      auditLogPageSchema.parse({
        rows: [],
        page: query.page,
        pageSize: AUDIT_LOG_PAGE_SIZE,
        total: count ?? 0,
      }),
    );
    return;
  }
  throwIfDbError(error);
  const rows = z.array(rowSchema).parse(data);

  // audit_log.actor_id has no foreign key (actors may be deleted), so names come from a second read.
  const actorIds = [...new Set(rows.map((r) => r.actor_id).filter((v): v is string => !!v))];
  const actors = new Map<string, { full_name: string | null; email: string | null }>();
  if (actorIds.length) {
    const { data: people, error: peopleError } = await db
      .from('profiles')
      .select('id, full_name, email')
      .in('id', actorIds);
    throwIfDbError(peopleError);
    for (const p of z
      .array(
        z.object({
          id: z.string(),
          full_name: z.string().nullable(),
          email: z.string().nullable(),
        }),
      )
      .parse(people))
      actors.set(p.id, p);
  }

  res.json(
    auditLogPageSchema.parse({
      rows: rows.map((r) => ({
        id: r.id,
        createdAt: r.created_at,
        actorId: r.actor_id,
        actorName: r.actor_id ? (actors.get(r.actor_id)?.full_name ?? null) : null,
        actorEmail: r.actor_id ? (actors.get(r.actor_id)?.email ?? null) : null,
        actorRole: r.actor_role,
        action: r.action,
        entity: r.entity,
        entityId: r.entity_id,
        before: r.before,
        after: r.after,
      })),
      page: query.page,
      pageSize: AUDIT_LOG_PAGE_SIZE,
      total: count ?? 0,
    }),
  );
});
