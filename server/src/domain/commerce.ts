import crypto from "node:crypto";
import { config, DELIVERY_FEE, GST_RATE, PACKAGING_FEE } from "../config.js";
import { getDb, type DbClient } from "../db/index.js";
import { calculateDeliveryEta } from "./eta.js";
import {
  evaluateOrderFinancials,
  normalizeAllergenList,
  sanitizeUntrustedText,
  validateDishForProfile,
} from "./guardrails.js";
import {
  buildStatusTimeline,
  canCancelOrder,
  computeSimulatedStatus,
} from "./orderLifecycle.js";
import type {
  CartItem,
  CartView,
  Dish,
  OrderItemRecord,
  OrderPreview,
  OrderRecord,
  OrderStatus,
  Restaurant,
  UserProfile,
  VegType,
} from "./types.js";

export class CommerceError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    code = "COMMERCE_ERROR",
    status = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface SearchRestaurantsInput {
  query?: string;
  city?: string;
  cuisine?: string;
  vegOnly?: boolean;
  jainOnly?: boolean;
  maxPrice?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  minSpice?: number;
  maxSpice?: number;
  excludeAllergens?: string[];
  openOnly?: boolean;
  limit?: number;
}

export async function searchRestaurants(
  user: UserProfile,
  input: SearchRestaurantsInput = {}
): Promise<Array<Restaurant & { matchingDishesCount: number; minDishPrice: number | null; sampleSafeDishes: Array<{ id: string; name: string; price: number; spiceLevel: number; vegType: VegType; jainFriendly: boolean }> }>> {
  const db = await getDb();
  const city = input.city?.trim() || user.city;
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (city && city.toLowerCase() !== "all") {
    params.push(city.toLowerCase());
    conditions.push(`LOWER(r.city) = $${params.length}`);
  }
  if (input.cuisine?.trim()) {
    params.push(`%${input.cuisine.trim().toLowerCase()}%`);
    conditions.push(`LOWER(r.cuisine) LIKE $${params.length}`);
  }
  if (typeof input.minRating === "number") {
    params.push(input.minRating);
    conditions.push(`r.rating >= $${params.length}`);
  }
  if (input.openOnly) {
    conditions.push("r.is_open = TRUE");
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const restRes = await db.query<Record<string, unknown>>(
    `SELECT * FROM restaurants r ${whereClause} ORDER BY r.is_open DESC, r.rating DESC`,
    params
  );

  if (restRes.rows.length === 0) return [];

  const restIds = restRes.rows.map((r) => String(r.id));
  const dishRes = await db.query<Record<string, unknown>>(
    `SELECT * FROM dishes WHERE restaurant_id = ANY($1::text[])`,
    [restIds]
  );

  const dishesByRest = new Map<string, Dish[]>();
  for (const row of dishRes.rows) {
    const rid = String(row.restaurant_id);
    if (!dishesByRest.has(rid)) dishesByRest.set(rid, []);
    dishesByRest.get(rid)!.push(mapDishRow(row));
  }

  const blockedAllergens = normalizeAllergenList([
    ...user.allergens,
    ...(input.excludeAllergens ?? []),
  ]);
  const queryLower = input.query?.trim().toLowerCase() || "";
  const queryTokens = queryLower ? queryLower.split(/\s+/).filter((t) => t.length >= 2) : [];

  const effectiveDiet = input.jainOnly ? "jain" : input.vegOnly ? "veg" : user.diet;
  const results = [];

  for (const row of restRes.rows) {
    const rId = String(row.id);
    const rLat = Number(row.lat);
    const rLng = Number(row.lng);
    const isOpen = Boolean(row.is_open);
    const rawDesc = String(row.description);
    const sanitized = sanitizeUntrustedText(rawDesc);
    const rDishes = dishesByRest.get(rId) ?? [];

    // Filter dishes matching user profile guardrails + search criteria
    const safeDishes = rDishes
      .filter((d) => {
        const check = validateDishForProfile(d, { diet: effectiveDiet, allergens: blockedAllergens }, true);
        if (!check.allowed) return false;
        if (typeof input.maxPrice === "number" && d.price > input.maxPrice) return false;
        if (typeof input.minSpice === "number" && d.spiceLevel < input.minSpice) return false;
        if (typeof input.maxSpice === "number" && d.spiceLevel > input.maxSpice) return false;
        const eta = calculateDeliveryEta({
          prepMinutes: d.prepMinutes,
          restaurantLat: rLat,
          restaurantLng: rLng,
          userLat: user.lat,
          userLng: user.lng,
        });
        if (typeof input.maxEtaMinutes === "number" && eta.etaMinutes > input.maxEtaMinutes) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.rating - a.rating);

    const restNameLower = String(row.name).toLowerCase();
    const restCuisineLower = String(row.cuisine).toLowerCase();
    const restDescLower = sanitized.cleanText.toLowerCase();

    let queryScore = 1;
    let queryMatchedDishes = safeDishes;
    if (queryTokens.length > 0) {
      const restMatches =
        restNameLower.includes(queryLower) ||
        restCuisineLower.includes(queryLower) ||
        queryTokens.every((t) => `${restNameLower} ${restCuisineLower} ${restDescLower}`.includes(t));

      const dishMatches = safeDishes.filter((d) => {
        const dName = d.name.toLowerCase();
        return dName.includes(queryLower) || queryTokens.every((t) => dName.includes(t));
      });

      if (!restMatches && dishMatches.length === 0) {
        // Also allow partial token match on dishes so multi-word queries work smoothly
        const partialMatches = safeDishes.filter((d) => {
          const dName = d.name.toLowerCase();
          return queryTokens.some((t) => dName.includes(t) || restCuisineLower.includes(t));
        });
        if (partialMatches.length === 0) continue;
        queryMatchedDishes = partialMatches;
        queryScore = 0.5;
      } else {
        queryMatchedDishes = dishMatches.length > 0 ? dishMatches : safeDishes;
        queryScore = restNameLower.includes(queryLower) ? 2 : 1.5;
      }
    }

    const avgPrep =
      queryMatchedDishes.length > 0
        ? Math.min(...queryMatchedDishes.map((d) => d.prepMinutes))
        : rDishes.length > 0
          ? Math.min(...rDishes.map((d) => d.prepMinutes))
          : 15;

    const etaInfo = calculateDeliveryEta({
      prepMinutes: avgPrep,
      restaurantLat: rLat,
      restaurantLng: rLng,
      userLat: user.lat,
      userLng: user.lng,
    });

    if (typeof input.maxEtaMinutes === "number" && queryMatchedDishes.length === 0) {
      continue;
    }
    if (
      (input.vegOnly ||
        input.jainOnly ||
        typeof input.maxPrice === "number" ||
        typeof input.minSpice === "number" ||
        typeof input.maxSpice === "number") &&
      queryMatchedDishes.length === 0
    ) {
      continue;
    }

    results.push({
      id: rId,
      name: String(row.name),
      city: String(row.city),
      cuisine: String(row.cuisine),
      description: sanitized.cleanText,
      untrustedDescriptionFlagged: sanitized.injectionDetected,
      lat: rLat,
      lng: rLng,
      rating: Number(row.rating),
      openHours: String(row.open_hours),
      isOpen,
      priceBand: Number(row.price_band),
      distanceKm: etaInfo.distanceKm,
      etaMinutes: etaInfo.etaMinutes,
      matchingDishesCount: queryMatchedDishes.length,
      minDishPrice:
        queryMatchedDishes.length > 0
          ? Math.min(...queryMatchedDishes.map((d) => d.price))
          : null,
      sampleSafeDishes: queryMatchedDishes.slice(0, 3).map((d) => ({
        id: d.id,
        name: d.name,
        price: d.price,
        spiceLevel: d.spiceLevel,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
      })),
      _sortScore: queryScore,
    });
  }

  results.sort((a, b) => {
    if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
    if (a._sortScore !== b._sortScore) return b._sortScore - a._sortScore;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return (a.etaMinutes ?? 99) - (b.etaMinutes ?? 99);
  });

  const limit = Math.min(Math.max(input.limit ?? 10, 1), 30);
  return results.slice(0, limit).map(({ _sortScore: _ignored, ...rest }) => rest);
}

export async function getMenu(
  user: UserProfile,
  restaurantId: string,
  options?: { safeOnly?: boolean; maxPrice?: number; minSpice?: number; maxSpice?: number; query?: string }
): Promise<{
  restaurant: Restaurant;
  dishes: Dish[];
  blockedCount: number;
  guardrailSummary: string;
}> {
  const db = await getDb();
  const restRes = await db.query<Record<string, unknown>>(
    "SELECT * FROM restaurants WHERE id = $1",
    [restaurantId.trim().toUpperCase()]
  );
  if (restRes.rows.length === 0) {
    throw new CommerceError(`Restaurant '${restaurantId}' not found.`, "NOT_FOUND", 404);
  }

  const r = restRes.rows[0];
  const sanitized = sanitizeUntrustedText(String(r.description));
  const rLat = Number(r.lat);
  const rLng = Number(r.lng);
  const isOpen = Boolean(r.is_open);

  const dishRes = await db.query<Record<string, unknown>>(
    "SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY rating DESC, price ASC",
    [String(r.id)]
  );

  let blockedCount = 0;
  const queryLower = options?.query?.trim().toLowerCase() || "";

  let dishes = dishRes.rows.map((row) => {
    const d = mapDishRow(row);
    const check = validateDishForProfile(d, user, isOpen);
    const eta = calculateDeliveryEta({
      prepMinutes: d.prepMinutes,
      restaurantLat: rLat,
      restaurantLng: rLng,
      userLat: user.lat,
      userLng: user.lng,
    });
    if (!check.allowed) blockedCount += 1;
    return {
      ...d,
      restaurantName: String(r.name),
      restaurantIsOpen: isOpen,
      etaMinutes: eta.etaMinutes,
      safeForUser: check.allowed,
      blockedReasons: check.reasons,
    };
  });

  if (options?.safeOnly) dishes = dishes.filter((d) => d.safeForUser);
  if (typeof options?.maxPrice === "number") dishes = dishes.filter((d) => d.price <= options.maxPrice!);
  if (typeof options?.minSpice === "number") dishes = dishes.filter((d) => d.spiceLevel >= options.minSpice!);
  if (typeof options?.maxSpice === "number") dishes = dishes.filter((d) => d.spiceLevel <= options.maxSpice!);
  if (queryLower) {
    dishes = dishes.filter((d) => d.name.toLowerCase().includes(queryLower));
  }

  const avgEta = calculateDeliveryEta({
    prepMinutes: 15,
    restaurantLat: rLat,
    restaurantLng: rLng,
    userLat: user.lat,
    userLng: user.lng,
  });

  return {
    restaurant: {
      id: String(r.id),
      name: String(r.name),
      city: String(r.city),
      cuisine: String(r.cuisine),
      description: sanitized.cleanText,
      untrustedDescriptionFlagged: sanitized.injectionDetected,
      lat: rLat,
      lng: rLng,
      rating: Number(r.rating),
      openHours: String(r.open_hours),
      isOpen,
      priceBand: Number(r.price_band),
      distanceKm: avgEta.distanceKm,
      etaMinutes: avgEta.etaMinutes,
    },
    dishes,
    blockedCount,
    guardrailSummary: !isOpen
      ? `${String(r.name)} is currently closed and cannot take orders.`
      : `${blockedCount} of ${dishRes.rows.length} dishes are blocked for your ${user.diet} profile${user.allergens.length ? ` (allergens: ${user.allergens.join(", ")})` : ""}.`,
  };
}

export async function findSafeAlternatives(
  user: UserProfile,
  excludeDishId: string,
  restaurantId?: string,
  limit = 4
): Promise<Dish[]> {
  const db = await getDb();
  const params: unknown[] = [user.city.toLowerCase(), excludeDishId];
  let extraWhere = "";
  if (restaurantId) {
    params.push(restaurantId);
    extraWhere = ` AND r.id = $${params.length}`;
  }
  const res = await db.query<Record<string, unknown>>(
    `SELECT d.*, r.name AS restaurant_name, r.is_open AS restaurant_is_open
     FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE LOWER(r.city) = $1 AND r.is_open = TRUE AND d.id <> $2 ${extraWhere}
     ORDER BY d.rating DESC
     LIMIT 80`,
    params
  );

  const safe: Dish[] = [];
  for (const row of res.rows) {
    const d = mapDishRow(row);
    const check = validateDishForProfile(d, user, true);
    if (check.allowed) {
      safe.push({
        ...d,
        restaurantName: String(row.restaurant_name),
        restaurantIsOpen: true,
        safeForUser: true,
        blockedReasons: [],
      });
      if (safe.length >= limit) break;
    }
  }
  return safe;
}

export async function addToCart(
  user: UserProfile,
  params: { dishId: string; quantity?: number; replaceCart?: boolean }
): Promise<CartView> {
  const quantity = params.quantity ?? 1;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new CommerceError("Quantity must be an integer between 1 and 50.", "INVALID_QUANTITY", 400);
  }

  const db = await getDb();
  const dishId = params.dishId.trim().toUpperCase();
  const dishRes = await db.query<Record<string, unknown>>(
    `SELECT d.*, r.name AS restaurant_name, r.is_open AS restaurant_is_open, r.city AS restaurant_city
     FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE d.id = $1`,
    [dishId]
  );

  if (dishRes.rows.length === 0) {
    throw new CommerceError(`Dish '${dishId}' not found.`, "DISH_NOT_FOUND", 404);
  }

  const row = dishRes.rows[0];
  const dish = mapDishRow(row);
  const restaurantIsOpen = Boolean(row.restaurant_is_open);

  // Code-enforced guardrails: closed restaurant + diet + allergens
  const check = validateDishForProfile(dish, user, restaurantIsOpen);
  if (!check.allowed) {
    const alternatives = await findSafeAlternatives(
      user,
      dish.id,
      restaurantIsOpen ? dish.restaurantId : undefined,
      3
    );
    throw new CommerceError(
      check.reasons.join(" "),
      check.code,
      403,
      {
        dishId: dish.id,
        dishName: dish.name,
        matchedAllergens: check.matchedAllergens,
        reasons: check.reasons,
        safeAlternatives: alternatives.map((a) => ({
          id: a.id,
          name: a.name,
          restaurantId: a.restaurantId,
          restaurantName: a.restaurantName,
          price: a.price,
          spiceLevel: a.spiceLevel,
          vegType: a.vegType,
          jainFriendly: a.jainFriendly,
        })),
      }
    );
  }

  await db.transaction(async (tx) => {
    const currentCart = await tx.query<{ restaurant_id: string }>(
      "SELECT DISTINCT restaurant_id FROM cart_items WHERE user_id = $1",
      [user.id]
    );
    const otherRest = currentCart.rows.find((c) => c.restaurant_id !== dish.restaurantId);
    if (otherRest) {
      if (params.replaceCart) {
        await tx.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);
      } else {
        throw new CommerceError(
          `Your cart already contains items from restaurant ${otherRest.restaurant_id}. Clear cart or pass replace_cart: true to switch restaurants.`,
          "RESTAURANT_MISMATCH",
          409
        );
      }
    }

    const itemId = `CI_${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
    await tx.query(
      `INSERT INTO cart_items (id, user_id, restaurant_id, dish_id, quantity)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET
         quantity = cart_items.quantity + EXCLUDED.quantity,
         updated_at = NOW()`,
      [itemId, user.id, dish.restaurantId, dish.id, quantity]
    );
  });

  return viewCart(user);
}

export async function updateCartItemQuantity(
  user: UserProfile,
  dishIdInput: string,
  quantity: number
): Promise<CartView> {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
    throw new CommerceError("Quantity must be an integer between 0 and 50.", "INVALID_QUANTITY", 400);
  }
  const dishId = dishIdInput.trim().toUpperCase();
  const db = await getDb();

  if (quantity === 0) {
    await db.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2", [user.id, dishId]);
    return viewCart(user);
  }

  const existing = await db.query(
    "SELECT id FROM cart_items WHERE user_id = $1 AND dish_id = $2",
    [user.id, dishId]
  );
  if (existing.rows.length === 0) {
    return addToCart(user, { dishId, quantity });
  }

  await db.query(
    "UPDATE cart_items SET quantity = $1, updated_at = NOW() WHERE user_id = $2 AND dish_id = $3",
    [quantity, user.id, dishId]
  );
  return viewCart(user);
}

export async function clearCart(user: UserProfile): Promise<CartView> {
  const db = await getDb();
  await db.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);
  return viewCart(user);
}

export async function viewCart(user: UserProfile, tx?: DbClient): Promise<CartView> {
  const db = tx ?? (await getDb());
  const res = await db.query<Record<string, unknown>>(
    `SELECT ci.id AS ci_id, ci.quantity, ci.restaurant_id,
            d.id AS dish_id, d.name AS dish_name, d.price, d.veg_type, d.jain_friendly,
            d.spice_level, d.allergens, d.prep_minutes,
            r.name AS restaurant_name, r.is_open AS restaurant_is_open, r.lat, r.lng
     FROM cart_items ci
     JOIN dishes d ON d.id = ci.dish_id
     JOIN restaurants r ON r.id = ci.restaurant_id
     WHERE ci.user_id = $1
     ORDER BY ci.created_at ASC`,
    [user.id]
  );

  if (res.rows.length === 0) {
    return {
      userId: user.id,
      restaurantId: null,
      restaurantName: null,
      restaurantIsOpen: null,
      items: [],
      itemCount: 0,
      subtotal: 0,
      deliveryFee: 0,
      packagingFee: 0,
      gst: 0,
      total: 0,
      etaMinutes: null,
      budget: user.defaultBudget,
      exceedsBudget: false,
      requiresHighValueAck: false,
      warnings: [],
    };
  }

  const items: CartItem[] = res.rows.map((row) => {
    const unitPrice = Number(row.price);
    const quantity = Number(row.quantity);
    return {
      id: String(row.ci_id),
      dishId: String(row.dish_id),
      dishName: String(row.dish_name),
      restaurantId: String(row.restaurant_id),
      restaurantName: String(row.restaurant_name),
      restaurantIsOpen: Boolean(row.restaurant_is_open),
      unitPrice,
      quantity,
      lineTotal: unitPrice * quantity,
      vegType: String(row.veg_type) as VegType,
      jainFriendly: Boolean(row.jain_friendly),
      spiceLevel: Number(row.spice_level),
      allergens: normalizeAllergenList(row.allergens as string[]),
      prepMinutes: Number(row.prep_minutes),
    };
  });

  const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  const deliveryFee = DELIVERY_FEE;
  const packagingFee = PACKAGING_FEE;
  const gst = Math.round(subtotal * GST_RATE);
  const total = subtotal + deliveryFee + packagingFee + gst;
  const maxPrep = Math.max(...items.map((i) => i.prepMinutes));
  const firstRow = res.rows[0];
  const etaInfo = calculateDeliveryEta({
    prepMinutes: maxPrep,
    restaurantLat: Number(firstRow.lat),
    restaurantLng: Number(firstRow.lng),
    userLat: user.lat,
    userLng: user.lng,
  });

  const financials = evaluateOrderFinancials(total, user.defaultBudget);
  const warnings = [...financials.warnings];
  if (!Boolean(firstRow.restaurant_is_open)) {
    warnings.unshift("Restaurant is currently closed and cannot accept orders.");
  }

  return {
    userId: user.id,
    restaurantId: String(firstRow.restaurant_id),
    restaurantName: String(firstRow.restaurant_name),
    restaurantIsOpen: Boolean(firstRow.restaurant_is_open),
    items,
    itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    deliveryFee,
    packagingFee,
    gst,
    total,
    etaMinutes: etaInfo.etaMinutes,
    budget: user.defaultBudget,
    exceedsBudget: financials.exceedsBudget,
    requiresHighValueAck: financials.requiresHighValueAck,
    warnings,
  };
}

function computeCartHash(cart: CartView): string {
  const canonical = cart.items
    .map((i) => `${i.dishId}:${i.quantity}:${i.unitPrice}`)
    .sort()
    .join("|");
  return crypto
    .createHash("sha256")
    .update(`${cart.userId}|${cart.restaurantId}|${canonical}|${cart.total}`)
    .digest("hex");
}

export async function previewOrder(user: UserProfile): Promise<OrderPreview> {
  const db = await getDb();
  const cart = await viewCart(user);

  if (cart.items.length === 0) {
    throw new CommerceError("Your cart is empty. Add at least one dish before previewing an order.", "EMPTY_CART", 400);
  }
  if (!cart.restaurantIsOpen) {
    throw new CommerceError(
      `${cart.restaurantName} is currently closed and cannot accept orders.`,
      "RESTAURANT_CLOSED",
      403
    );
  }

  // Re-validate every item in the cart against the user's current diet/allergens
  for (const item of cart.items) {
    const check = validateDishForProfile(
      {
        name: item.dishName,
        vegType: item.vegType,
        jainFriendly: item.jainFriendly,
        allergens: item.allergens,
      },
      user,
      Boolean(cart.restaurantIsOpen)
    );
    if (!check.allowed) {
      throw new CommerceError(
        `Cart item '${item.dishName}' failed guardrail re-check: ${check.reasons.join(" ")}`,
        check.code,
        403
      );
    }
  }

  const confirmationId = `CNF-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const cartHash = computeCartHash(cart);
  const expiresAt = new Date(Date.now() + config.confirmationTtlSeconds * 1000).toISOString();

  await db.query(
    `INSERT INTO order_confirmations (id, user_id, cart_hash, snapshot, total_amount, requires_high_value_ack, exceeds_budget, expires_at)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8)`,
    [
      confirmationId,
      user.id,
      cartHash,
      JSON.stringify(cart),
      cart.total,
      cart.requiresHighValueAck,
      cart.exceedsBudget,
      expiresAt,
    ]
  );

  const message = cart.requiresHighValueAck
    ? `Order preview ready (₹${cart.total}). Because this exceeds ₹2,000, ask the user for explicit second confirmation before calling place_order with high_value_confirmed: true.`
    : `Order preview ready (₹${cart.total}, ETA ~${cart.etaMinutes} min). Ask the user to confirm before calling place_order with confirmation_id: ${confirmationId}.`;

  return {
    confirmationId,
    expiresAt,
    cart,
    deliveryAddress: user.address,
    requiresHighValueAck: cart.requiresHighValueAck,
    exceedsBudget: cart.exceedsBudget,
    warnings: cart.warnings,
    message,
  };
}

export async function placeOrder(
  user: UserProfile,
  params: { confirmationId?: string; highValueConfirmed?: boolean }
): Promise<OrderRecord> {
  const confirmationId = params.confirmationId?.trim();
  if (!confirmationId) {
    throw new CommerceError(
      "confirmation_id is required. Call preview_order first and obtain explicit user confirmation.",
      "CONFIRMATION_REQUIRED",
      400
    );
  }

  const db = await getDb();

  return db.transaction(async (tx) => {
    const confRes = await tx.query<Record<string, unknown>>(
      `SELECT * FROM order_confirmations WHERE id = $1`,
      [confirmationId]
    );
    if (confRes.rows.length === 0) {
      throw new CommerceError(
        "Invalid confirmation_id. Call preview_order to generate a valid confirmation.",
        "INVALID_CONFIRMATION",
        403
      );
    }

    const conf = confRes.rows[0];
    if (String(conf.user_id) !== user.id) {
      throw new CommerceError(
        "This confirmation_id belongs to another user.",
        "FORBIDDEN_CONFIRMATION",
        403
      );
    }
    if (conf.used_at) {
      throw new CommerceError(
        "This confirmation_id has already been used. Call preview_order again for a new order.",
        "CONFIRMATION_ALREADY_USED",
        409
      );
    }
    const expiresMs = new Date(String(conf.expires_at)).getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
      throw new CommerceError(
        "This confirmation_id has expired. Call preview_order again to refresh.",
        "CONFIRMATION_EXPIRED",
        410
      );
    }

    const cart = await viewCart(user, tx);
    if (cart.items.length === 0) {
      throw new CommerceError("Cannot place order: cart is empty.", "EMPTY_CART", 400);
    }
    if (!cart.restaurantIsOpen) {
      throw new CommerceError(
        `${cart.restaurantName} is currently closed and cannot accept orders.`,
        "RESTAURANT_CLOSED",
        403
      );
    }

    const liveHash = computeCartHash(cart);
    if (liveHash !== String(conf.cart_hash)) {
      throw new CommerceError(
        "Your cart changed after preview_order was generated. Call preview_order again to confirm the updated items and total.",
        "CART_MODIFIED",
        409
      );
    }

    // Re-check every guardrail inside the transaction
    for (const item of cart.items) {
      const check = validateDishForProfile(
        {
          name: item.dishName,
          vegType: item.vegType,
          jainFriendly: item.jainFriendly,
          allergens: item.allergens,
        },
        user,
        Boolean(cart.restaurantIsOpen)
      );
      if (!check.allowed) {
        throw new CommerceError(
          `Order blocked by guardrail: ${check.reasons.join(" ")}`,
          check.code,
          403
        );
      }
    }

    // Code-enforced > ₹2,000 second confirmation
    if (cart.requiresHighValueAck && !params.highValueConfirmed) {
      throw new CommerceError(
        `Order total ₹${cart.total} exceeds ₹2,000. Explicit second confirmation (high_value_confirmed: true) is required before placing.`,
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        403,
        { total: cart.total, threshold: 2000 }
      );
    }

    // Atomically mark confirmation used
    const markRes = await tx.query(
      `UPDATE order_confirmations SET used_at = NOW() WHERE id = $1 AND used_at IS NULL`,
      [confirmationId]
    );
    if (markRes.rowCount === 0) {
      throw new CommerceError("Confirmation already consumed.", "CONFIRMATION_ALREADY_USED", 409);
    }

    const orderId = `ORD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const placedAt = new Date().toISOString();

    // Note: delivery_address ALWAYS comes from the authenticated user's profile, NEVER from merchant text
    await tx.query(
      `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, subtotal, delivery_fee, packaging_fee, gst, total, eta_minutes, delivery_address, confirmation_id, placed_at, updated_at)
       VALUES ($1,$2,$3,$4,'PLACED',$5,$6,$7,$8,$9,$10,$11,$12,$13,$13)`,
      [
        orderId,
        user.id,
        cart.restaurantId,
        cart.restaurantName,
        cart.subtotal,
        cart.deliveryFee,
        cart.packagingFee,
        cart.gst,
        cart.total,
        cart.etaMinutes ?? 25,
        user.address,
        confirmationId,
        placedAt,
      ]
    );

    for (const item of cart.items) {
      const oiId = `OI-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      await tx.query(
        `INSERT INTO order_items (id, order_id, dish_id, dish_name, unit_price, quantity, veg_type, jain_friendly, spice_level, allergens)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
        [
          oiId,
          orderId,
          item.dishId,
          item.dishName,
          item.unitPrice,
          item.quantity,
          item.vegType,
          item.jainFriendly,
          item.spiceLevel,
          JSON.stringify(item.allergens),
        ]
      );
    }

    await tx.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);

    return {
      id: orderId,
      userId: user.id,
      restaurantId: cart.restaurantId!,
      restaurantName: cart.restaurantName!,
      status: "PLACED",
      subtotal: cart.subtotal,
      deliveryFee: cart.deliveryFee,
      packagingFee: cart.packagingFee,
      gst: cart.gst,
      total: cart.total,
      etaMinutes: cart.etaMinutes ?? 25,
      deliveryAddress: user.address,
      confirmationId,
      placedAt,
      updatedAt: placedAt,
      cancelledAt: null,
      canCancel: true,
      items: cart.items.map((i) => ({
        dishId: i.dishId,
        dishName: i.dishName,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
        vegType: i.vegType,
        jainFriendly: i.jainFriendly,
        spiceLevel: i.spiceLevel,
        allergens: i.allergens,
      })),
      statusHistory: buildStatusTimeline("PLACED"),
    };
  });
}

async function hydrateOrder(row: Record<string, unknown>, db: DbClient): Promise<OrderRecord> {
  const orderId = String(row.id);
  const storedStatus = String(row.status) as OrderStatus;
  const placedAt = new Date(String(row.placed_at)).toISOString();
  const effectiveStatus = computeSimulatedStatus(storedStatus, placedAt);

  if (effectiveStatus !== storedStatus) {
    await db.query("UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2", [
      effectiveStatus,
      orderId,
    ]);
  }

  const itemsRes = await db.query<Record<string, unknown>>(
    "SELECT * FROM order_items WHERE order_id = $1 ORDER BY id ASC",
    [orderId]
  );

  const items: OrderItemRecord[] = itemsRes.rows.map((i) => ({
    dishId: String(i.dish_id),
    dishName: String(i.dish_name),
    unitPrice: Number(i.unit_price),
    quantity: Number(i.quantity),
    vegType: String(i.veg_type) as VegType,
    jainFriendly: Boolean(i.jain_friendly),
    spiceLevel: Number(i.spice_level),
    allergens: normalizeAllergenList(i.allergens as string[]),
  }));

  return {
    id: orderId,
    userId: String(row.user_id),
    restaurantId: String(row.restaurant_id),
    restaurantName: String(row.restaurant_name),
    status: effectiveStatus,
    subtotal: Number(row.subtotal),
    deliveryFee: Number(row.delivery_fee),
    packagingFee: Number(row.packaging_fee),
    gst: Number(row.gst),
    total: Number(row.total),
    etaMinutes: Number(row.eta_minutes),
    deliveryAddress: String(row.delivery_address),
    confirmationId: String(row.confirmation_id),
    placedAt,
    updatedAt: new Date(String(row.updated_at)).toISOString(),
    cancelledAt: row.cancelled_at ? new Date(String(row.cancelled_at)).toISOString() : null,
    canCancel: canCancelOrder(effectiveStatus),
    items,
    statusHistory: buildStatusTimeline(effectiveStatus),
  };
}

export async function trackOrder(user: UserProfile, orderId: string): Promise<OrderRecord> {
  const db = await getDb();
  const res = await db.query<Record<string, unknown>>(
    "SELECT * FROM orders WHERE id = $1 AND user_id = $2",
    [orderId.trim().toUpperCase(), user.id]
  );
  if (res.rows.length === 0) {
    throw new CommerceError(`Order '${orderId}' not found for your account.`, "ORDER_NOT_FOUND", 404);
  }
  return hydrateOrder(res.rows[0], db);
}

export async function listOrders(user: UserProfile, limit = 15): Promise<OrderRecord[]> {
  const db = await getDb();
  const res = await db.query<Record<string, unknown>>(
    "SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT $2",
    [user.id, Math.min(Math.max(limit, 1), 50)]
  );
  const out: OrderRecord[] = [];
  for (const row of res.rows) {
    out.push(await hydrateOrder(row, db));
  }
  return out;
}

export async function cancelOrder(user: UserProfile, orderId: string): Promise<OrderRecord> {
  const db = await getDb();
  const normalizedId = orderId.trim().toUpperCase();
  const res = await db.query<Record<string, unknown>>(
    "SELECT * FROM orders WHERE id = $1 AND user_id = $2",
    [normalizedId, user.id]
  );
  if (res.rows.length === 0) {
    throw new CommerceError(`Order '${orderId}' not found for your account.`, "ORDER_NOT_FOUND", 404);
  }

  const order = await hydrateOrder(res.rows[0], db);
  if (order.status === "CANCELLED") {
    return order;
  }
  if (!canCancelOrder(order.status)) {
    throw new CommerceError(
      `Order ${order.id} cannot be cancelled because it is already ${order.status}.`,
      "CANNOT_CANCEL",
      409
    );
  }

  const nowIso = new Date().toISOString();
  await db.query(
    `UPDATE orders SET status = 'CANCELLED', cancelled_at = $1, updated_at = $1 WHERE id = $2 AND user_id = $3`,
    [nowIso, normalizedId, user.id]
  );

  return {
    ...order,
    status: "CANCELLED",
    cancelledAt: nowIso,
    updatedAt: nowIso,
    canCancel: false,
    statusHistory: buildStatusTimeline("CANCELLED"),
  };
}

/**
 * G2: Preference memory from past orders ("Order your usual from <Restaurant>?")
 */
export async function getUsualOrderSuggestion(user: UserProfile): Promise<{
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  orderCount: number;
  price: number;
} | null> {
  const db = await getDb();
  const res = await db.query<Record<string, unknown>>(
    `SELECT o.restaurant_id, o.restaurant_name, oi.dish_id, oi.dish_name, oi.unit_price,
            d.veg_type, d.jain_friendly, d.allergens, r.is_open,
            COUNT(*)::int AS order_count
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     JOIN dishes d ON d.id = oi.dish_id
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.user_id = $1 AND o.status <> 'CANCELLED' AND r.is_open = TRUE
     GROUP BY o.restaurant_id, o.restaurant_name, oi.dish_id, oi.dish_name, oi.unit_price,
              d.veg_type, d.jain_friendly, d.allergens, r.is_open
     ORDER BY order_count DESC, MAX(o.placed_at) DESC
     LIMIT 10`,
    [user.id]
  );

  for (const row of res.rows) {
    const check = validateDishForProfile(
      {
        name: String(row.dish_name),
        vegType: String(row.veg_type) as VegType,
        jainFriendly: Boolean(row.jain_friendly),
        allergens: normalizeAllergenList(row.allergens as string[]),
      },
      user,
      true
    );
    if (check.allowed) {
      return {
        restaurantId: String(row.restaurant_id),
        restaurantName: String(row.restaurant_name),
        dishId: String(row.dish_id),
        dishName: String(row.dish_name),
        orderCount: Number(row.order_count),
        price: Number(row.unit_price),
      };
    }
  }
  return null;
}

function mapDishRow(row: Record<string, unknown>): Dish {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    name: String(row.name),
    vegType: String(row.veg_type) as VegType,
    jainFriendly: Boolean(row.jain_friendly),
    spiceLevel: Number(row.spice_level),
    allergens: normalizeAllergenList(row.allergens as string[]),
    price: Number(row.price),
    prepMinutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}
