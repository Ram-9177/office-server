import { z } from 'zod';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import {
  aiApps,
  aiCalls,
  aiConnections,
  ALLOWED_MCP_TOOL_NAMES,
  MCP_TOOLS,
  runMcpTool,
  type AiAppRow,
  type AiCallRow,
  type AiConnectionRow,
} from '../mcp';
import { enterBusiness, officeAsAWhole, tidy } from '../services/businesses';
import {
  documents,
  findDocument,
  maySee,
  noSuchDocument,
  showDocument,
  type DocumentRow,
} from '../services/documents';
import { findMatter } from '../services/matters';
import { pageOf } from '../services/reach';

/**
 * MCP gateway, AI app governance, and Library research verification routes (batch 11).
 */
export const MCP_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/ai/apps',
    permission: 'office.ai.view',
    kind: 'read',
    async work({ tx, user, access }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const isManager = access.may('office.ai.manage', place);

      const apps = await aiApps(tx)
        .where('campus_id', user.campusId)
        .orderBy('name', 'asc')
        .select<AiAppRow[]>('*');

      const connRows = await aiConnections(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'ai_connections.user_id')
        .where('ai_connections.campus_id', user.campusId)
        .modify((qb) => {
          if (!isManager) void qb.where('ai_connections.user_id', user.userId);
        })
        .select<(AiConnectionRow & { user_name: string | null })[]>(
          'ai_connections.*',
          'shadow_users.display_name as user_name',
        );

      return {
        status: 200,
        body: {
          apps: apps.map((a) => ({
            id: a.id,
            clientKey: a.client_key,
            name: a.name,
            enabled: a.enabled,
            createdAt: a.created_at.toISOString(),
          })),
          connections: connRows.map((c) => ({
            id: c.id,
            appId: c.app_id,
            user: { id: c.user_id, name: c.user_name ?? null },
            active: c.active,
            revokedAt: c.revoked_at?.toISOString() ?? null,
          })),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/ai/calls',
    permission: 'office.ai.view',
    kind: 'read',
    input: { query: paged({}) },
    async work({ tx, user, query, access }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const isManager = access.may('office.ai.manage', place);

      const base = aiCalls(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'ai_calls.user_id')
        .where('ai_calls.campus_id', user.campusId)
        .modify((qb) => {
          if (!isManager) void qb.where('ai_calls.user_id', user.userId);
        });
      const { total, rows } = await pageOf<AiCallRow & { user_name: string | null }>(
        base,
        query,
        [{ column: 'ai_calls.created_at', order: 'desc' }],
        ['ai_calls.*', 'shadow_users.display_name as user_name'],
      );
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((r) => ({
            id: r.id,
            user: { id: r.user_id, name: r.user_name ?? null },
            appId: r.app_id,
            toolName: r.tool_name,
            summary: r.summary,
            allowed: r.allowed,
            createdAt: r.created_at.toISOString(),
          })),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/ai/apps',
    permission: 'office.ai.manage',
    kind: 'act',
    input: {
      body: z.strictObject({
        clientKey: z
          .string()
          .transform((s) => tidy(s).toLowerCase())
          .pipe(z.string().regex(/^[a-z0-9][a-z0-9_-]{1,60}$/)),
        name: z.string().transform(tidy).pipe(z.string().min(2).max(100)),
        enabled: z.boolean().default(true),
      }),
    },
    async work({ tx, user, body, access, record }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const existing = await aiApps(tx)
        .where({ campus_id: user.campusId })
        .whereRaw('lower(client_key) = ?', [body.clientKey])
        .first<AiAppRow | undefined>();
      let appRow: AiAppRow;
      if (existing === undefined) {
        const [inserted] = await aiApps(tx)
          .insert({
            org_id: user.orgId,
            campus_id: user.campusId,
            client_key: body.clientKey,
            name: body.name,
            enabled: body.enabled,
            created_by: user.userId,
          })
          .returning<AiAppRow[]>('*');
        if (inserted === undefined) throw new Error('Failed to register AI app.');
        appRow = inserted;
      } else {
        const [updated] = await aiApps(tx)
          .where('id', existing.id)
          .update({ name: body.name, enabled: body.enabled, updated_at: tx.fn.now() })
          .returning<AiAppRow[]>('*');
        if (updated === undefined) throw new Error('Failed to update AI app.');
        appRow = updated;
      }
      await record({
        place,
        recordType: 'ai_app',
        recordId: appRow.id,
        change: { clientKey: appRow.client_key, enabled: appRow.enabled },
      });
      return {
        status: existing === undefined ? 201 : 200,
        body: {
          id: appRow.id,
          clientKey: appRow.client_key,
          name: appRow.name,
          enabled: appRow.enabled,
          createdAt: appRow.created_at.toISOString(),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/ai/connections',
    permission: 'office.ai.connect',
    kind: 'act',
    input: {
      body: z.strictObject({
        appId: input.id(),
        active: z.boolean().default(true),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const appRow = await aiApps(tx)
        .where({ id: body.appId, campus_id: user.campusId })
        .first<AiAppRow | undefined>();
      if (appRow === undefined) {
        throw new Refusal(404, 'NOT_FOUND', 'There is no such AI tool.');
      }
      if (body.active && !appRow.enabled) {
        throw new Refusal(403, 'APP_DISABLED', 'The Admin has switched off this AI tool.');
      }
      const existing = await aiConnections(tx)
        .where({ campus_id: user.campusId, user_id: user.userId, app_id: appRow.id })
        .first<AiConnectionRow | undefined>();
      let conn: AiConnectionRow;
      if (existing === undefined) {
        const [inserted] = await aiConnections(tx)
          .insert({
            org_id: user.orgId,
            campus_id: user.campusId,
            user_id: user.userId,
            app_id: appRow.id,
            active: body.active,
            revoked_by: body.active ? null : user.userId,
            revoked_at: body.active ? null : now,
          })
          .returning<AiConnectionRow[]>('*');
        if (inserted === undefined) throw new Error('Connection not saved.');
        conn = inserted;
      } else {
        const [updated] = await aiConnections(tx)
          .where('id', existing.id)
          .update({
            active: body.active,
            revoked_by: body.active ? null : user.userId,
            revoked_at: body.active ? null : now,
            updated_at: tx.fn.now(),
          })
          .returning<AiConnectionRow[]>('*');
        if (updated === undefined) throw new Error('Connection update failed.');
        conn = updated;
      }
      await record({
        place,
        recordType: 'ai_connection',
        recordId: conn.id,
        change: { app: appRow.client_key, active: conn.active },
      });
      return {
        status: 200,
        body: { id: conn.id, appId: conn.app_id, active: conn.active },
      };
    },
  }),

  route({
    method: 'post',
    path: '/ai/connections/:id/switch',
    permission: 'office.ai.manage',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({ active: z.boolean() }),
    },
    async work({ tx, user, now, params, body, access, record }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const existing = await aiConnections(tx)
        .where({ id: params.id, campus_id: user.campusId })
        .forUpdate()
        .first<AiConnectionRow | undefined>();
      if (existing === undefined) {
        throw new Refusal(404, 'NOT_FOUND', 'There is no such AI connection.');
      }
      const [updated] = await aiConnections(tx)
        .where('id', existing.id)
        .update({
          active: body.active,
          revoked_by: body.active ? null : user.userId,
          revoked_at: body.active ? null : now,
          updated_at: tx.fn.now(),
        })
        .returning<AiConnectionRow[]>('*');
      if (updated === undefined) throw new Error('Failed to switch connection.');
      await record({
        place,
        recordType: 'ai_connection',
        recordId: updated.id,
        change: { switchedByAdmin: true, active: updated.active },
      });
      return { status: 200, body: { id: updated.id, active: updated.active } };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/check',
    permission: 'office.research.check',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, now, params, access, record, unchanged }) {
      const found = await findDocument(tx, params.id);
      const { business } = await findMatter(tx, found.matter_id);
      const place = enterBusiness(access, business);
      if (!maySee(access, found, business)) throw noSuchDocument();
      if (found.checked) {
        unchanged();
        return { status: 200, body: showDocument(found) };
      }
      const [updated] = await documents(tx)
        .where('id', found.id)
        .update({
          checked: true,
          checked_by: user.userId,
          checked_at: now,
          updated_at: tx.fn.now(),
        })
        .returning<DocumentRow[]>('*');
      if (updated === undefined) throw noSuchDocument();
      await record({
        place,
        recordType: 'document',
        recordId: updated.id,
        change: { checked: true },
      });
      return { status: 200, body: showDocument(updated) };
    },
  }),

  route({
    method: 'post',
    path: '/mcp',
    permission: 'office.ai.connect',
    kind: 'act',
    input: {
      body: z.strictObject({
        jsonrpc: z.literal('2.0'),
        id: z.union([z.string(), z.number()]).optional(),
        method: z.enum(['initialize', 'tools/list', 'tools/call']),
        params: z
          .object({
            appKey: z.string().optional(),
            name: z.string().optional(),
            arguments: z.record(z.string(), z.unknown()).optional(),
          })
          .optional(),
      }),
    },
    async work({ tx, user, now, body, access, record, vault }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);

      // Verify user has an active enabled connection matching appKey (or any active enabled connection if omitted).
      const appKey = body.params?.appKey?.trim().toLowerCase();
      const conns = await aiConnections(tx)
        .join('ai_apps', 'ai_apps.id', 'ai_connections.app_id')
        .where({
          'ai_connections.campus_id': user.campusId,
          'ai_connections.user_id': user.userId,
          'ai_connections.active': true,
          'ai_apps.enabled': true,
        })
        .modify((qb) => {
          if (appKey !== undefined && appKey !== '') {
            void qb.whereRaw('lower(ai_apps.client_key) = ?', [appKey]);
          }
        })
        .select<{ id: string; app_id: string; client_key: string }[]>(
          'ai_connections.id',
          'ai_connections.app_id',
          'ai_apps.client_key',
        );
      const activeConn = conns[0];
      if (activeConn === undefined) {
        throw new Refusal(
          403,
          'AI_SWITCHED_OFF',
          'Your AI connection is switched off or not enabled by the Admin.',
        );
      }

      if (body.method === 'initialize') {
        await record({
          place,
          recordType: 'ai_connection',
          recordId: activeConn.id,
          change: { mcp: 'initialize', app: activeConn.client_key },
        });
        return {
          status: 200,
          body: {
            jsonrpc: '2.0',
            id: body.id ?? null,
            result: {
              protocolVersion: '2024-11-05',
              serverInfo: { name: 'office-mcp', version: '1.0.0' },
              capabilities: { tools: {} },
            },
          },
        };
      }

      if (body.method === 'tools/list') {
        await record({
          place,
          recordType: 'ai_connection',
          recordId: activeConn.id,
          change: { mcp: 'tools/list' },
        });
        return {
          status: 200,
          body: {
            jsonrpc: '2.0',
            id: body.id ?? null,
            result: { tools: MCP_TOOLS },
          },
        };
      }

      const toolName = (body.params?.name ?? '').trim();
      const args = body.params?.arguments ?? {};
      if (!ALLOWED_MCP_TOOL_NAMES.has(toolName)) {
        await aiCalls(tx).insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          user_id: user.userId,
          app_id: activeConn.app_id,
          tool_name: toolName || 'unknown',
          summary: 'Refused forbidden tool',
          allowed: false,
        });
        await record({
          place,
          recordType: 'ai_connection',
          recordId: activeConn.id,
          change: { refusedTool: toolName },
        });
        return {
          status: 200,
          body: {
            jsonrpc: '2.0',
            id: body.id ?? null,
            error: {
              code: -32601,
              message: `Tool "${toolName}" is not allowed through Office MCP.`,
            },
          },
        };
      }

      const result = await runMcpTool(
        tx,
        vault,
        { userId: user.userId, orgId: user.orgId, campusId: user.campusId, now, access },
        toolName,
        args,
      );
      await aiCalls(tx).insert({
        org_id: user.orgId,
        campus_id: user.campusId,
        user_id: user.userId,
        app_id: activeConn.app_id,
        tool_name: toolName,
        summary: Object.keys(args).join(',').slice(0, 120),
        allowed: true,
      });
      await record({
        place,
        recordType: 'ai_connection',
        recordId: activeConn.id,
        change: { toolName },
      });
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: body.id ?? null,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
          },
        },
      };
    },
  }),
];
