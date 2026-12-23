import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  createUser,
  issueSessionToken,
  normalizeCity,
  requireAuth,
  revokeSessionToken,
  verifyPassword,
  type AuthedRequest,
} from "../auth/auth.js";
import { CITY_CENTERS } from "../config.js";
import { getDb } from "../db/index.js";
import { normalizeAllergenList } from "../domain/guardrails.js";

const router = Router();

const dietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);

const signupSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(80),
  password: z.string().min(6).max(128),
  city: z.string().optional(),
  address: z.string().optional(),
  diet: dietSchema.optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().int().min(50).max(50000).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const updateProfileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().optional(),
  address: z.string().min(3).max(200).optional(),
  diet: dietSchema.optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().int().min(50).max(50000).optional(),
});

const evalTokenSchema = z.object({
  diet: dietSchema.default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().default("Bengaluru"),
  budget: z.number().positive().default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

// POST /api/auth/signup
router.post("/auth/signup", async (req, res, next) => {
  try {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid signup payload", details: parsed.error.flatten() });
      return;
    }
    const db = await getDb();
    const existing = await db.query("SELECT id FROM users WHERE email = $1", [
      parsed.data.email.trim().toLowerCase(),
    ]);
    if (existing.rows.length > 0) {
      res.status(409).json({ error: "An account with this email already exists." });
      return;
    }

    const user = await createUser(parsed.data);
    const token = await issueSessionToken(user.id, "web-signup");
    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
router.post("/auth/login", async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid email or password format." });
      return;
    }
    const db = await getDb();
    const result = await db.query<Record<string, unknown>>(
      "SELECT * FROM users WHERE email = $1",
      [parsed.data.email.trim().toLowerCase()]
    );
    const row = result.rows[0];
    if (!row || !verifyPassword(parsed.data.password, String(row.password_hash))) {
      res.status(401).json({ error: "Invalid email or password." });
      return;
    }

    const token = await issueSessionToken(String(row.id), "web-login");
    res.json({
      token,
      user: {
        id: String(row.id),
        email: String(row.email),
        name: String(row.name),
        city: String(row.city),
        address: String(row.address),
        lat: Number(row.lat),
        lng: Number(row.lng),
        diet: String(row.diet),
        allergens: normalizeAllergenList(row.allergens as string[]),
        defaultBudget: Number(row.default_budget),
        isEval: Boolean(row.is_eval),
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout
router.post("/auth/logout", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    if (req.token) await revokeSessionToken(req.token);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// GET /api/profile
router.get("/profile", requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// PUT /api/profile
router.put("/profile", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid profile payload", details: parsed.error.flatten() });
      return;
    }
    const current = req.user!;
    const city = parsed.data.city ? normalizeCity(parsed.data.city) : current.city;
    const center = CITY_CENTERS[normalizeCity(city)];
    const allergens = parsed.data.allergens
      ? normalizeAllergenList(parsed.data.allergens)
      : current.allergens;
    const name = parsed.data.name?.trim() || current.name;
    const address =
      parsed.data.address?.trim() ||
      (parsed.data.city && parsed.data.city !== current.city ? center.defaultAddress : current.address);
    const diet = parsed.data.diet ?? current.diet;
    const budget = parsed.data.defaultBudget ?? current.defaultBudget;

    const db = await getDb();
    await db.query(
      `UPDATE users
       SET name = $1, city = $2, address = $3, lat = $4, lng = $5,
           diet = $6, allergens = $7::jsonb, default_budget = $8, updated_at = NOW()
       WHERE id = $9`,
      [name, city, address, center.lat, center.lng, diet, JSON.stringify(allergens), budget, current.id]
    );

    res.json({
      user: {
        ...current,
        name,
        city,
        address,
        lat: center.lat,
        lng: center.lng,
        diet,
        allergens,
        defaultBudget: budget,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * REQUIRED EVALUATOR CONTRACT:
 * POST /api/eval/token
 * Body: {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Creates a fresh isolated user with that profile and returns {"token": "..."}, usable as MCP bearer token.
 */
router.post("/eval/token", async (req, res, next) => {
  try {
    const parsed = evalTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid eval token profile", details: parsed.error.flatten() });
      return;
    }

    const nonce = crypto.randomBytes(6).toString("hex");
    const city = normalizeCity(parsed.data.city);
    const user = await createUser({
      email: `eval-${nonce}@eval.twiggy.local`,
      name: parsed.data.name || `Eval User (${parsed.data.diet}, ${city})`,
      password: crypto.randomBytes(18).toString("base64url"),
      city,
      address: parsed.data.address,
      diet: parsed.data.diet,
      allergens: parsed.data.allergens,
      defaultBudget: Math.round(parsed.data.budget),
      isEval: true,
    });

    const token = await issueSessionToken(user.id, "eval-token", 1);
    res.status(201).json({
      token,
      user: {
        id: user.id,
        city: user.city,
        diet: user.diet,
        allergens: user.allergens,
        budget: user.defaultBudget,
        address: user.address,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
