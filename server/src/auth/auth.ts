import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { CITY_CENTERS, CITIES, type City } from "../config.js";
import { getDb } from "../db/index.js";
import { normalizeAllergenList } from "../domain/guardrails.js";
import type { Diet, UserProfile } from "../domain/types.js";

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function normalizeCity(input?: string): City {
  if (!input) return "Bengaluru";
  const lower = input.trim().toLowerCase();
  const alias: Record<string, City> = {
    bangalore: "Bengaluru",
    bengaluru: "Bengaluru",
    mumbai: "Mumbai",
    bombay: "Mumbai",
    delhi: "Delhi",
    "new delhi": "Delhi",
    hyderabad: "Hyderabad",
    pune: "Pune",
    chennai: "Chennai",
    madras: "Chennai",
  };
  if (alias[lower]) return alias[lower];
  const exact = CITIES.find((c) => c.toLowerCase() === lower);
  return exact ?? "Bengaluru";
}

export async function issueSessionToken(userId: string, label = "web", ttlDays = 7): Promise<string> {
  const db = await getDb();
  const rawToken = `twg_${crypto.randomBytes(24).toString("base64url")}`;
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();

  await db.query(
    `INSERT INTO sessions (token_hash, user_id, label, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [tokenHash, userId, label, expiresAt]
  );

  return rawToken;
}

export async function revokeSessionToken(rawToken: string): Promise<void> {
  const db = await getDb();
  await db.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(rawToken)]);
}

function rowToUser(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    city: String(row.city),
    address: String(row.address),
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: String(row.diet) as Diet,
    allergens: normalizeAllergenList(row.allergens as string[]),
    defaultBudget: Number(row.default_budget),
    isEval: Boolean(row.is_eval),
    createdAt: row.created_at ? String(row.created_at) : undefined,
  };
}

export async function getUserById(userId: string): Promise<UserProfile | null> {
  const db = await getDb();
  const res = await db.query("SELECT * FROM users WHERE id = $1", [userId]);
  return res.rows[0] ? rowToUser(res.rows[0]) : null;
}

export async function getUserByToken(rawToken: string): Promise<UserProfile | null> {
  if (!rawToken) return null;
  const db = await getDb();
  const res = await db.query(
    `SELECT u.*
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
    [hashToken(rawToken)]
  );
  return res.rows[0] ? rowToUser(res.rows[0]) : null;
}

export async function createUser(params: {
  email: string;
  name: string;
  password: string;
  city?: string;
  address?: string;
  diet?: Diet;
  allergens?: string[];
  defaultBudget?: number;
  isEval?: boolean;
}): Promise<UserProfile> {
  const db = await getDb();
  const city = normalizeCity(params.city);
  const center = CITY_CENTERS[city];
  const id = `U_${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const allergens = normalizeAllergenList(params.allergens);
  const diet: Diet = params.diet ?? "veg";
  const defaultBudget =
    params.defaultBudget && params.defaultBudget > 0 ? Math.round(params.defaultBudget) : 500;

  const res = await db.query(
    `INSERT INTO users (id, email, name, password_hash, city, address, lat, lng, diet, allergens, default_budget, is_eval)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12)
     RETURNING *`,
    [
      id,
      params.email.trim().toLowerCase(),
      params.name.trim(),
      hashPassword(params.password),
      city,
      params.address?.trim() || center.defaultAddress,
      center.lat,
      center.lng,
      diet,
      JSON.stringify(allergens),
      defaultBudget,
      Boolean(params.isEval),
    ]
  );

  return rowToUser(res.rows[0]);
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  // Support SSE EventSource where Authorization header isn't customizable
  if (typeof req.query.token === "string" && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

export interface AuthedRequest extends Request {
  user?: UserProfile;
  token?: string;
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Missing bearer token" });
      return;
    }
    const user = await getUserByToken(token);
    if (!user) {
      res.status(401).json({ error: "Invalid or expired bearer token" });
      return;
    }
    req.user = user;
    req.token = token;
    next();
  } catch (err) {
    next(err);
  }
}
