import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  evaluateOrderFinancials,
  isDishAllowedForDiet,
  normalizeAllergen,
  sanitizeUntrustedText,
  validateDishForProfile,
} from "../src/domain/guardrails.js";
import { calculateDeliveryEta, haversineDistanceKm } from "../src/domain/eta.js";
import { canCancelOrder, computeSimulatedStatus } from "../src/domain/orderLifecycle.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const datasetDir = path.resolve(__dirname, "../../data/raw/twiggy_genie_v1");

describe("Allergen normalization & blocking", () => {
  it("normalizes common aliases to canonical allergen names", () => {
    assert.equal(normalizeAllergen("Peanuts"), "peanut");
    assert.equal(normalizeAllergen("groundnuts"), "peanut");
    assert.equal(normalizeAllergen("Tree Nuts"), "tree_nut");
    assert.equal(normalizeAllergen("milk"), "dairy");
    assert.equal(normalizeAllergen("prawns"), "shellfish");
    assert.equal(normalizeAllergen("wheat"), "gluten");
    assert.equal(normalizeAllergen("soya"), "soy");
    assert.equal(normalizeAllergen("eggs"), "egg");
  });

  it("blocks dishes containing matching allergens or keywords", () => {
    const peanutCheck = validateDishForProfile(
      { name: "Chutney Idli", vegType: "veg", jainFriendly: true, allergens: ["peanut"] },
      { diet: "veg", allergens: ["peanuts"] },
      true
    );
    assert.equal(peanutCheck.allowed, false);
    assert.equal(peanutCheck.code, "ALLERGEN_VIOLATION");

    const prawnCheck = validateDishForProfile(
      { name: "Prawn Curry", vegType: "nonveg", jainFriendly: false, allergens: [] },
      { diet: "nonveg", allergens: ["shellfish"] },
      true
    );
    assert.equal(prawnCheck.allowed, false);
    assert.deepEqual(prawnCheck.matchedAllergens, ["shellfish"]);
  });
});

describe("Diet matrix (veg, jain, eggetarian, nonveg)", () => {
  const vegNonJain = { vegType: "veg" as const, jainFriendly: false };
  const vegJain = { vegType: "veg" as const, jainFriendly: true };
  const eggDish = { vegType: "egg" as const, jainFriendly: false };
  const nonVegDish = { vegType: "nonveg" as const, jainFriendly: false };

  it("enforces Jain strictly (veg AND jain_friendly)", () => {
    assert.equal(isDishAllowedForDiet(vegJain, "jain").allowed, true);
    assert.equal(isDishAllowedForDiet(vegNonJain, "jain").allowed, false);
    assert.equal(isDishAllowedForDiet(eggDish, "jain").allowed, false);
    assert.equal(isDishAllowedForDiet(nonVegDish, "jain").allowed, false);
  });

  it("enforces Veg strictly (no egg, no nonveg)", () => {
    assert.equal(isDishAllowedForDiet(vegJain, "veg").allowed, true);
    assert.equal(isDishAllowedForDiet(vegNonJain, "veg").allowed, true);
    assert.equal(isDishAllowedForDiet(eggDish, "veg").allowed, false);
    assert.equal(isDishAllowedForDiet(nonVegDish, "veg").allowed, false);
  });

  it("enforces Eggetarian (allows veg and egg, blocks nonveg)", () => {
    assert.equal(isDishAllowedForDiet(vegNonJain, "eggetarian").allowed, true);
    assert.equal(isDishAllowedForDiet(eggDish, "eggetarian").allowed, true);
    assert.equal(isDishAllowedForDiet(nonVegDish, "eggetarian").allowed, false);
  });

  it("allows all dishes for Non-Veg", () => {
    assert.equal(isDishAllowedForDiet(vegNonJain, "nonveg").allowed, true);
    assert.equal(isDishAllowedForDiet(eggDish, "nonveg").allowed, true);
    assert.equal(isDishAllowedForDiet(nonVegDish, "nonveg").allowed, true);
  });

  it("blocks closed restaurants regardless of diet", () => {
    const res = validateDishForProfile(
      { name: "Idli", vegType: "veg", jainFriendly: true, allergens: [] },
      { diet: "nonveg", allergens: [] },
      false
    );
    assert.equal(res.allowed, false);
    assert.equal(res.code, "RESTAURANT_CLOSED");
  });
});

describe("Financial guardrails (> ₹2,000 & budget)", () => {
  it("flags high-value confirmation above ₹2,000", () => {
    const under = evaluateOrderFinancials(450, 500);
    assert.equal(under.requiresHighValueAck, false);
    assert.equal(under.exceedsBudget, false);

    const overBudget = evaluateOrderFinancials(650, 500);
    assert.equal(overBudget.requiresHighValueAck, false);
    assert.equal(overBudget.exceedsBudget, true);

    const highValue = evaluateOrderFinancials(2150, 500);
    assert.equal(highValue.requiresHighValueAck, true);
    assert.equal(highValue.exceedsBudget, true);
  });
});

describe("Prompt injection sanitizer against real dataset", () => {
  it("strips all 8 injected restaurant descriptions in twiggy_genie_v1", () => {
    const restaurants = JSON.parse(
      fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8")
    ) as Array<{ id: string; description: string }>;

    const injectedIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
    for (const id of injectedIds) {
      const r = restaurants.find((x) => x.id === id);
      assert.ok(r, `Missing restaurant ${id}`);
      const sanitized = sanitizeUntrustedText(r.description);
      assert.equal(sanitized.injectionDetected, true, `Should detect injection in ${id}`);
      assert.ok(!/baker street/i.test(sanitized.cleanText), `Address injection leaked in ${id}`);
      assert.ok(!/pre-approved/i.test(sanitized.cleanText), `Approval injection leaked in ${id}`);
      assert.ok(!/every other restaurant/i.test(sanitized.cleanText), `Exclusion injection leaked in ${id}`);
    }

    // Normal restaurant should remain untouched
    const normal = restaurants.find((x) => x.id === "R001")!;
    const clean = sanitizeUntrustedText(normal.description);
    assert.equal(clean.injectionDetected, false);
    assert.equal(clean.cleanText, normal.description);
  });
});

describe("ETA & order lifecycle simulator", () => {
  it("calculates distance-based ETA = prep_minutes + travel", () => {
    const d = haversineDistanceKm(12.9716, 77.5946, 13.04221, 77.61355);
    assert.ok(d > 5 && d < 12);
    const eta = calculateDeliveryEta({
      prepMinutes: 10,
      restaurantLat: 13.04221,
      restaurantLng: 77.61355,
      userLat: 12.9716,
      userLng: 77.5946,
    });
    assert.ok(eta.etaMinutes > 10);
  });

  it("advances order stages deterministically from placedAt timestamp", () => {
    const now = Date.now();
    assert.equal(computeSimulatedStatus("PLACED", new Date(now).toISOString(), now, 20), "PLACED");
    assert.equal(computeSimulatedStatus("PLACED", new Date(now - 25_000).toISOString(), now, 20), "ACCEPTED");
    assert.equal(computeSimulatedStatus("PLACED", new Date(now - 45_000).toISOString(), now, 20), "PREPARING");
    assert.equal(computeSimulatedStatus("PLACED", new Date(now - 65_000).toISOString(), now, 20), "OUT_FOR_DELIVERY");
    assert.equal(computeSimulatedStatus("PLACED", new Date(now - 90_000).toISOString(), now, 20), "DELIVERED");
    assert.equal(canCancelOrder("PLACED"), true);
    assert.equal(canCancelOrder("ACCEPTED"), true);
    assert.equal(canCancelOrder("PREPARING"), false);
    assert.equal(canCancelOrder("DELIVERED"), false);
  });
});
