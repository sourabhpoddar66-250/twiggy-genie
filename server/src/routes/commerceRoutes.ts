import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../auth/auth.js";
import { CITY_CENTERS, config, normalizeCitySafe } from "./routeHelpers.js";
import { getDb } from "../db/index.js";
import {
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  getMenu,
  getUsualOrderSuggestion,
  listOrders,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from "../domain/commerce.js";

const router = Router();

// GET /api/restaurants
router.get("/restaurants", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const q = req.query;
    const restaurants = await searchRestaurants(req.user!, {
      query: typeof q.query === "string" ? q.query : undefined,
      city: typeof q.city === "string" ? q.city : undefined,
      cuisine: typeof q.cuisine === "string" ? q.cuisine : undefined,
      vegOnly: q.veg_only === "true" || q.vegOnly === "true",
      jainOnly: q.jain_only === "true" || q.jainOnly === "true",
      maxPrice: q.max_price ? Number(q.max_price) : undefined,
      minRating: q.min_rating ? Number(q.min_rating) : undefined,
      maxEtaMinutes: q.max_eta ? Number(q.max_eta) : undefined,
      minSpice: q.min_spice !== undefined ? Number(q.min_spice) : undefined,
      maxSpice: q.max_spice !== undefined ? Number(q.max_spice) : undefined,
      openOnly: q.open_only === "true",
      limit: q.limit ? Number(q.limit) : 20,
    });
    res.json({ restaurants });
  } catch (err) {
    next(err);
  }
});

// GET /api/restaurants/:id/menu
router.get("/restaurants/:id/menu", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const q = req.query;
    const result = await getMenu(req.user!, String(req.params.id), {
      safeOnly: q.safe_only === "true",
      maxPrice: q.max_price ? Number(q.max_price) : undefined,
      query: typeof q.query === "string" ? q.query : undefined,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// GET /api/cart
router.get("/cart", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const cart = await viewCart(req.user!);
    res.json({ cart });
  } catch (err) {
    next(err);
  }
});

// POST /api/cart/items
router.post("/cart/items", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const parsed = z
      .object({
        dishId: z.string().min(1),
        quantity: z.number().int().min(1).max(50).optional(),
        replaceCart: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid cart item payload" });
      return;
    }
    const cart = await addToCart(req.user!, parsed.data);
    res.json({ cart });
  } catch (err) {
    next(err);
  }
});

// PUT /api/cart/items/:dishId
router.put("/cart/items/:dishId", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const parsed = z.object({ quantity: z.number().int().min(0).max(50) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid quantity" });
      return;
    }
    const cart = await updateCartItemQuantity(req.user!, String(req.params.dishId), parsed.data.quantity);
    res.json({ cart });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/cart
router.delete("/cart", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const cart = await clearCart(req.user!);
    res.json({ cart });
  } catch (err) {
    next(err);
  }
});

// POST /api/orders/preview
router.post("/orders/preview", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const preview = await previewOrder(req.user!);
    res.json({ preview });
  } catch (err) {
    next(err);
  }
});

// POST /api/orders
router.post("/orders", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const parsed = z
      .object({
        confirmationId: z.string().min(1),
        highValueConfirmed: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "confirmationId is required" });
      return;
    }
    const order = await placeOrder(req.user!, parsed.data);
    res.status(201).json({ order });
  } catch (err) {
    next(err);
  }
});

// GET /api/orders
router.get("/orders", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const orders = await listOrders(req.user!);
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

// GET /api/orders/:id
router.get("/orders/:id", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const order = await trackOrder(req.user!, String(req.params.id));
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

// POST /api/orders/:id/cancel
router.post("/orders/:id/cancel", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const order = await cancelOrder(req.user!, String(req.params.id));
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * G3: Live order tracking over Server-Sent Events (SSE)
 */
router.get("/orders/:id/stream", requireAuth, async (req: AuthedRequest, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const orderId = String(req.params.id);
  const user = req.user!;
  let closed = false;
  let lastStatus = "";

  req.on("close", () => {
    closed = true;
  });

  const pushUpdate = async () => {
    if (closed) return true;
    try {
      const order = await trackOrder(user, orderId);
      if (order.status !== lastStatus) {
        lastStatus = order.status;
        res.write(`data: ${JSON.stringify(order)}\n\n`);
      }
      if (order.status === "DELIVERED" || order.status === "CANCELLED") {
        res.end();
        return true;
      }
      return false;
    } catch {
      res.write(`event: error\ndata: ${JSON.stringify({ error: "Order not found" })}\n\n`);
      res.end();
      return true;
    }
  };

  const doneNow = await pushUpdate();
  if (doneNow) return;

  const intervalMs = Math.max(2000, Math.min(5000, Math.floor((config.orderStageSeconds * 1000) / 4)));
  const timer = setInterval(async () => {
    const finished = await pushUpdate();
    if (finished || closed) {
      clearInterval(timer);
    }
  }, intervalMs);
});

/**
 * G2: Preference memory ("Your usual from ...?")
 */
router.get("/usual", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const usual = await getUsualOrderSuggestion(req.user!);
    res.json({ usual });
  } catch (err) {
    next(err);
  }
});

/**
 * BONUS: Contextual Time-of-Day + Weather suggestions
 */
router.get("/suggestions", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user!;
    const istHour = Number(
      new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "numeric",
        hour12: false,
      }).format(new Date())
    );

    let mealPeriod = "Lunch";
    let suggestedCuisine = "North Indian";
    let tagline = "Power through the afternoon with safe, hearty bowls.";
    if (istHour >= 6 && istHour < 11) {
      mealPeriod = "Breakfast";
      suggestedCuisine = "South Indian";
      tagline = "Crisp morning picks delivered hot.";
    } else if (istHour >= 15 && istHour < 18) {
      mealPeriod = "Evening Snack";
      suggestedCuisine = "Street Food";
      tagline = "Chai-time favourites tailored to your diet.";
    } else if (istHour >= 18 && istHour < 22) {
      mealPeriod = "Dinner";
      suggestedCuisine = "Biryani";
      tagline = "Unwind with crowd-pleasing comfort food.";
    } else if (istHour >= 22 || istHour < 6) {
      mealPeriod = "Late Night";
      suggestedCuisine = "Chinese";
      tagline = "Fast late-night cravings still open right now.";
    }

    // Attempt live weather lookup from Open-Meteo (no API key needed!) with fast timeout fallback
    const cityKey = normalizeCitySafe(user.city);
    const coords = CITY_CENTERS[cityKey];
    let weather: { tempC: number; condition: string; isRainy: boolean } = {
      tempC: 27,
      condition: "Pleasant",
      isRainy: false,
    };

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1800);
      const wxResp = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,weather_code`,
        { signal: controller.signal }
      );
      clearTimeout(timeout);
      if (wxResp.ok) {
        const wxJson = (await wxResp.json()) as {
          current?: { temperature_2m?: number; weather_code?: number };
        };
        const code = wxJson.current?.weather_code ?? 0;
        const tempC = Math.round(wxJson.current?.temperature_2m ?? 27);
        const isRainy = code >= 51 && code <= 99;
        weather = {
          tempC,
          isRainy,
          condition: isRainy ? "Rainy" : code >= 1 && code <= 3 ? "Cloudy" : "Clear",
        };
        if (isRainy) {
          suggestedCuisine = "Street Food";
          tagline = `Rainy in ${user.city} (${tempC}°C) — hot comfort picks ready fast!`;
        }
      }
    } catch {
      // Graceful offline fallback
    }

    const picks = await searchRestaurants(user, {
      cuisine: suggestedCuisine,
      openOnly: true,
      limit: 3,
    });

    res.json({
      mealPeriod,
      weather,
      suggestedCuisine,
      tagline,
      picks: picks.flatMap((r) =>
        r.sampleSafeDishes.slice(0, 1).map((d) => ({
          restaurantId: r.id,
          restaurantName: r.name,
          rating: r.rating,
          etaMinutes: r.etaMinutes,
          dishId: d.id,
          dishName: d.name,
          price: d.price,
          spiceLevel: d.spiceLevel,
          prompt: `Order ${d.name} from ${r.name}`,
        }))
      ),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * BONUS: Group Orders — friends add items from a shared link (?group=GRP-XXXX)
 */
router.post("/group-orders", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const parsed = z
      .object({
        restaurantId: z.string().min(1),
        title: z.string().min(1).max(80).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "restaurantId is required" });
      return;
    }

    const menu = await getMenu(req.user!, parsed.data.restaurantId);
    if (!menu.restaurant.isOpen) {
      throw new CommerceError(`${menu.restaurant.name} is closed right now.`, "RESTAURANT_CLOSED", 403);
    }

    const db = await getDb();
    const id = `GRP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const title = parsed.data.title?.trim() || `${req.user!.name.split(" ")[0]}'s Group Order`;

    await db.query(
      `INSERT INTO group_orders (id, host_user_id, restaurant_id, restaurant_name, title, status)
       VALUES ($1,$2,$3,$4,$5,'OPEN')`,
      [id, req.user!.id, menu.restaurant.id, menu.restaurant.name, title]
    );

    res.status(201).json({
      groupOrder: {
        id,
        hostUserId: req.user!.id,
        restaurantId: menu.restaurant.id,
        restaurantName: menu.restaurant.name,
        title,
        status: "OPEN",
        items: [],
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/group-orders/:id (public shareable view so friends with link can see & join!)
router.get("/group-orders/:id", async (req, res, next) => {
  try {
    const id = String(req.params.id).trim().toUpperCase();
    const db = await getDb();
    const grpRes = await db.query<Record<string, unknown>>(
      "SELECT * FROM group_orders WHERE id = $1",
      [id]
    );
    if (grpRes.rows.length === 0) {
      res.status(404).json({ error: "Group order not found" });
      return;
    }
    const g = grpRes.rows[0];
    const itemsRes = await db.query<Record<string, unknown>>(
      "SELECT * FROM group_order_items WHERE group_order_id = $1 ORDER BY created_at ASC",
      [id]
    );
    const dishRes = await db.query<Record<string, unknown>>(
      "SELECT id, name, price, veg_type, jain_friendly, spice_level, allergens FROM dishes WHERE restaurant_id = $1 ORDER BY rating DESC LIMIT 20",
      [String(g.restaurant_id)]
    );

    res.json({
      groupOrder: {
        id: String(g.id),
        hostUserId: String(g.host_user_id),
        restaurantId: String(g.restaurant_id),
        restaurantName: String(g.restaurant_name),
        title: String(g.title),
        status: String(g.status),
        items: itemsRes.rows.map((i) => ({
          id: String(i.id),
          participantName: String(i.participant_name),
          dishId: String(i.dish_id),
          dishName: String(i.dish_name),
          unitPrice: Number(i.unit_price),
          quantity: Number(i.quantity),
        })),
        menu: dishRes.rows.map((d) => ({
          id: String(d.id),
          name: String(d.name),
          price: Number(d.price),
          vegType: String(d.veg_type),
          jainFriendly: Boolean(d.jain_friendly),
          spiceLevel: Number(d.spice_level),
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/group-orders/:id/items (friends add items via share link)
router.post("/group-orders/:id/items", async (req, res, next) => {
  try {
    const id = String(req.params.id).trim().toUpperCase();
    const parsed = z
      .object({
        participantName: z.string().min(1).max(40),
        dishId: z.string().min(1),
        quantity: z.number().int().min(1).max(10).default(1),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "participantName, dishId, and quantity are required" });
      return;
    }

    const db = await getDb();
    const grpRes = await db.query<Record<string, unknown>>(
      "SELECT * FROM group_orders WHERE id = $1 AND status = 'OPEN'",
      [id]
    );
    if (grpRes.rows.length === 0) {
      res.status(404).json({ error: "Group order not found or already closed" });
      return;
    }
    const dishRes = await db.query<Record<string, unknown>>(
      "SELECT * FROM dishes WHERE id = $1 AND restaurant_id = $2",
      [parsed.data.dishId.toUpperCase(), String(grpRes.rows[0].restaurant_id)]
    );
    if (dishRes.rows.length === 0) {
      res.status(404).json({ error: "Dish not found at this group order's restaurant" });
      return;
    }

    const d = dishRes.rows[0];
    const itemId = `GOI-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    await db.query(
      `INSERT INTO group_order_items (id, group_order_id, participant_name, dish_id, dish_name, unit_price, quantity)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [itemId, id, parsed.data.participantName.trim(), String(d.id), String(d.name), Number(d.price), parsed.data.quantity]
    );
    res.status(201).json({ ok: true, id: itemId });
  } catch (err) {
    next(err);
  }
});

// POST /api/group-orders/:id/import-to-cart (host imports safe group items into their cart!)
router.post("/group-orders/:id/import-to-cart", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id).trim().toUpperCase();
    const db = await getDb();
    const grpRes = await db.query<Record<string, unknown>>(
      "SELECT * FROM group_orders WHERE id = $1 AND host_user_id = $2",
      [id, req.user!.id]
    );
    if (grpRes.rows.length === 0) {
      res.status(404).json({ error: "Group order not found for your account" });
      return;
    }
    const itemsRes = await db.query<Record<string, unknown>>(
      "SELECT * FROM group_order_items WHERE group_order_id = $1",
      [id]
    );
    const added: string[] = [];
    const skipped: Array<{ dishName: string; reason: string }> = [];

    for (const row of itemsRes.rows) {
      try {
        await addToCart(req.user!, {
          dishId: String(row.dish_id),
          quantity: Number(row.quantity),
          replaceCart: added.length === 0,
        });
        added.push(`${row.quantity}× ${row.dish_name} (${row.participant_name})`);
      } catch (err) {
        skipped.push({
          dishName: String(row.dish_name),
          reason: err instanceof Error ? err.message : "Blocked by guardrail",
        });
      }
    }

    const cart = await viewCart(req.user!);
    res.json({ cart, added, skipped });
  } catch (err) {
    next(err);
  }
});

export default router;
