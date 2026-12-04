import { Hono } from "hono";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { CreateCalendarEventSchema, UpdateCalendarEventSchema } from "@shared/schemas";
import type { CalendarEventItem } from "@shared/types";
import type { AppBindings } from "../env";
import { calendarEvents, getDb } from "../db";
import { generateId } from "../lib/crypto";
import { requireAuth } from "../lib/auth";
import { broadcastEvent } from "../lib/realtime";
import { pushEventToGoogleCalendar } from "../lib/integrations/google";
import { pushEventToOutlookCalendar } from "../lib/integrations/microsoft";

export const calendarRoutes = new Hono<AppBindings>();

function toEventItem(e: typeof calendarEvents.$inferSelect): CalendarEventItem {
  return {
    id: e.id,
    externalProvider: e.externalProvider,
    externalId: e.externalId,
    title: e.title,
    description: e.description,
    startAt: e.startAt,
    endAt: e.endAt,
    allDay: Boolean(e.allDay),
    color: e.color,
    createdBy: e.createdBy,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
}

calendarRoutes.get(
  "/events",
  requireAuth({ allowDevice: true, allowUser: true, apiScope: "calendar:read" }),
  async (c) => {
    const db = getDb(c.env.DB);
    const from = c.req.query("from");
    const to = c.req.query("to");

    const conditions = [];
    if (from) conditions.push(gte(calendarEvents.startAt, from));
    if (to) conditions.push(lte(calendarEvents.startAt, to));

    const rows =
      conditions.length > 0
        ? await db
            .select()
            .from(calendarEvents)
            .where(and(...conditions))
            .orderBy(asc(calendarEvents.startAt))
            .limit(100)
            .all()
        : await db.select().from(calendarEvents).orderBy(asc(calendarEvents.startAt)).limit(100).all();

    return c.json({ events: rows.map(toEventItem) });
  }
);

calendarRoutes.post(
  "/events",
  requireAuth({ allowUser: true, apiScope: "calendar:write" }),
  async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CreateCalendarEventSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
    }

    const principal = c.get("principal")!;
    const createdBy =
      principal.kind === "user"
        ? principal.user.name
        : principal.kind === "apikey"
          ? principal.apiKey.name
          : "system";

    const eventPayload = {
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      startAt: parsed.data.startAt,
      endAt: parsed.data.endAt ?? null,
      allDay: Boolean(parsed.data.allDay),
    };

    // Google / Outlook は排他運用のため有効な方へ双方向書き出し
    const googleEventId = await pushEventToGoogleCalendar(c.env, eventPayload);
    const outlookEventId = googleEventId ? null : await pushEventToOutlookCalendar(c.env, eventPayload);

    const db = getDb(c.env.DB);
    const nowIso = new Date().toISOString();
    const record = {
      id: generateId("evt"),
      externalProvider: googleEventId ? "google" : outlookEventId ? "outlook" : null,
      externalId: googleEventId ?? outlookEventId,
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      startAt: parsed.data.startAt,
      endAt: parsed.data.endAt ?? null,
      allDay: parsed.data.allDay ? 1 : 0,
      color: parsed.data.color ?? "#0f766e",
      createdBy,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await db.insert(calendarEvents).values(record);
    c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "calendar:changed" }));

    return c.json({ ok: true, event: toEventItem(record) }, 201);
  }
);

calendarRoutes.patch(
  "/events/:id",
  requireAuth({ allowUser: true, apiScope: "calendar:write" }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateCalendarEventSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
    }

    const db = getDb(c.env.DB);
    const existing = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id)).get();
    if (!existing) {
      return c.json({ error: "NotFound" }, 404);
    }

    const nowIso = new Date().toISOString();
    await db
      .update(calendarEvents)
      .set({
        title: parsed.data.title ?? existing.title,
        description: parsed.data.description !== undefined ? parsed.data.description : existing.description,
        startAt: parsed.data.startAt ?? existing.startAt,
        endAt: parsed.data.endAt !== undefined ? parsed.data.endAt : existing.endAt,
        allDay: parsed.data.allDay !== undefined ? (parsed.data.allDay ? 1 : 0) : existing.allDay,
        color: parsed.data.color ?? existing.color,
        updatedAt: nowIso,
      })
      .where(eq(calendarEvents.id, id))
      .run();

    const updated = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id)).get();
    c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "calendar:changed" }));

    return c.json({ ok: true, event: updated ? toEventItem(updated) : null });
  }
);

calendarRoutes.delete(
  "/events/:id",
  requireAuth({ allowUser: true, apiScope: "calendar:write" }),
  async (c) => {
    const id = c.req.param("id");
    const db = getDb(c.env.DB);
    await db.delete(calendarEvents).where(eq(calendarEvents.id, id)).run();
    c.executionCtx.waitUntil(broadcastEvent(c.env, { type: "calendar:changed" }));
    return c.json({ ok: true });
  }
);
