import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CITY_CENTERS, config } from "../config.js";
import { getDb, type Database } from "./index.js";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export async function seedDatabase(db?: Database): Promise<{
  restaurants: number;
  dishes: number;
  skipped: boolean;
}> {
  const database = db ?? (await getDb());

  const existing = await database.query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM restaurants");
  const existingDishes = await database.query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM dishes");

  if (Number(existing.rows[0]?.cnt) >= 120 && Number(existingDishes.rows[0]?.cnt) >= 3000) {
    await ensureDemoUser(database);
    return {
      restaurants: Number(existing.rows[0].cnt),
      dishes: Number(existingDishes.rows[0].cnt),
      skipped: true,
    };
  }

  const restaurantsPath = path.join(config.datasetDir, "restaurants.json");
  const dishesPath = path.join(config.datasetDir, "dishes.json");

  const restaurants = JSON.parse(fs.readFileSync(restaurantsPath, "utf8")) as RawRestaurant[];
  const dishes = JSON.parse(fs.readFileSync(dishesPath, "utf8")) as RawDish[];

  await database.transaction(async (tx) => {
    for (const r of restaurants) {
      await tx.query(
        `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           city = EXCLUDED.city,
           cuisine = EXCLUDED.cuisine,
           description = EXCLUDED.description,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           rating = EXCLUDED.rating,
           open_hours = EXCLUDED.open_hours,
           is_open = EXCLUDED.is_open,
           price_band = EXCLUDED.price_band`,
        [
          r.id,
          r.name,
          r.city,
          r.cuisine,
          r.description,
          r.lat,
          r.lng,
          r.rating,
          r.open_hours,
          r.is_open,
          r.price_band,
        ]
      );
    }

    // Batch insert dishes in chunks of 100 for fast startup
    const chunkSize = 100;
    for (let i = 0; i < dishes.length; i += chunkSize) {
      const chunk = dishes.slice(i, i + chunkSize);
      const values: unknown[] = [];
      const placeholders = chunk.map((d, idx) => {
        const base = idx * 10;
        values.push(
          d.id,
          d.restaurant_id,
          d.name,
          d.veg_type,
          Boolean(d.jain_friendly),
          d.spice_level,
          JSON.stringify(d.allergens ?? []),
          d.price,
          d.prep_minutes,
          d.rating
        );
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7}::jsonb,$${base + 8},$${base + 9},$${base + 10})`;
      });
      await tx.query(
        `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
         VALUES ${placeholders.join(",")}
         ON CONFLICT (id) DO UPDATE SET
           restaurant_id = EXCLUDED.restaurant_id,
           name = EXCLUDED.name,
           veg_type = EXCLUDED.veg_type,
           jain_friendly = EXCLUDED.jain_friendly,
           spice_level = EXCLUDED.spice_level,
           allergens = EXCLUDED.allergens,
           price = EXCLUDED.price,
           prep_minutes = EXCLUDED.prep_minutes,
           rating = EXCLUDED.rating`,
        values
      );
    }
  });

  await ensureDemoUser(database);

  return {
    restaurants: restaurants.length,
    dishes: dishes.length,
    skipped: false,
  };
}

export async function ensureDemoUser(database: Database): Promise<void> {
  const demoEmail = "demo@twiggy.ai";
  const existing = await database.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
    demoEmail,
  ]);
  if (existing.rows.length > 0) return;

  const center = CITY_CENTERS.Bengaluru;
  await database.query(
    `INSERT INTO users (id, email, name, password_hash, city, address, lat, lng, diet, allergens, default_budget, is_eval)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,FALSE)`,
    [
      "U_DEMO",
      demoEmail,
      "Saurabh (Demo)",
      hashPassword("twiggy-demo-2026"),
      "Bengaluru",
      center.defaultAddress,
      center.lat,
      center.lng,
      "veg",
      JSON.stringify(["peanut"]),
      500,
    ]
  );

  // Seed one historical delivered order for demo preference memory ("Order your usual")
  const dishRes = await database.query<{
    id: string;
    restaurant_id: string;
    name: string;
    price: number;
    veg_type: string;
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    r_name: string;
  }>(
    `SELECT d.*, r.name AS r_name
     FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.city = 'Bengaluru' AND r.is_open = TRUE AND d.veg_type = 'veg'
       AND NOT (d.allergens @> '["peanut"]'::jsonb)
     ORDER BY d.rating DESC
     LIMIT 1`
  );
  if (dishRes.rows[0]) {
    const d = dishRes.rows[0];
    const subtotal = d.price;
    const gst = Math.round(subtotal * 0.05);
    const total = subtotal + 30 + 15 + gst;
    await database.query(
      `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, subtotal, delivery_fee, packaging_fee, gst, total, eta_minutes, delivery_address, confirmation_id, placed_at)
       VALUES ($1,$2,$3,$4,'DELIVERED',$5,30,15,$6,$7,24,$8,'SEED-CONF', NOW() - INTERVAL '2 days')
       ON CONFLICT (id) DO NOTHING`,
      ["ORD-DEMO01", "U_DEMO", d.restaurant_id, d.r_name, subtotal, gst, total, center.defaultAddress]
    );
    await database.query(
      `INSERT INTO order_items (id, order_id, dish_id, dish_name, unit_price, quantity, veg_type, jain_friendly, spice_level, allergens)
       VALUES ($1,$2,$3,$4,$5,1,$6,$7,$8,$9::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        "OI-DEMO01",
        "ORD-DEMO01",
        d.id,
        d.name,
        d.price,
        d.veg_type,
        d.jain_friendly,
        d.spice_level,
        JSON.stringify(d.allergens ?? []),
      ]
    );
  }
}

// Allow running directly via `npm run seed`
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("seed.ts")) {
  seedDatabase()
    .then((res) => {
      console.log(`[seed] Ready: ${res.restaurants} restaurants, ${res.dishes} dishes (skipped=${res.skipped})`);
      process.exit(0);
    })
    .catch((err) => {
      console.error("[seed] Failed:", err);
      process.exit(1);
    });
}
