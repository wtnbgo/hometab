import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { SetupSchema } from "@shared/schemas";
import type { AppBindings } from "../env";
import { getDb, householdSettings, sessions, users } from "../db";
import { generateId, generateToken, hashPassword, sha256Hex } from "../lib/crypto";
import { setSessionCookie } from "../lib/auth";

export const setupRoutes = new Hono<AppBindings>();

setupRoutes.get("/status", async (c) => {
  const db = getDb(c.env.DB);
  const household = await db
    .select()
    .from(householdSettings)
    .where(eq(householdSettings.id, "default"))
    .get();
  return c.json({
    initialized: Boolean(household),
    householdName: household?.householdName ?? null,
  });
});

setupRoutes.post("/", async (c) => {
  const db = getDb(c.env.DB);
  const existing = await db
    .select()
    .from(householdSettings)
    .where(eq(householdSettings.id, "default"))
    .get();

  if (existing) {
    return c.json({ error: "AlreadyInitialized", message: "初期セットアップは完了しています" }, 409);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = SetupSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "ValidationError", details: parsed.error.flatten() }, 400);
  }

  const now = new Date().toISOString();
  const data = parsed.data;
  const userId = generateId("usr");
  const passwordHash = await hashPassword(data.adminPassword);

  await db.insert(householdSettings).values({
    id: "default",
    householdName: data.householdName,
    locationName: data.locationName,
    lat: data.lat,
    lon: data.lon,
    timezone: c.env.TIMEZONE ?? "Asia/Tokyo",
    createdAt: now,
    updatedAt: now,
  });

  await db.insert(users).values({
    id: userId,
    email: data.adminEmail.toLowerCase(),
    name: data.adminName,
    role: "admin",
    passwordHash,
    canCall: 1,
    canAutoAnswer: 1,
    createdAt: now,
  });

  const rawSessionToken = generateToken(32);
  const tokenHash = await sha256Hex(rawSessionToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  await db.insert(sessions).values({
    id: generateId("ses"),
    userId,
    tokenHash,
    expiresAt,
    createdAt: now,
  });

  setSessionCookie(c, rawSessionToken);

  return c.json(
    {
      ok: true,
      user: {
        id: userId,
        email: data.adminEmail.toLowerCase(),
        name: data.adminName,
        role: "admin",
      },
    },
    201
  );
});
