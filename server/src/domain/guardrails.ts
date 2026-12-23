import { HIGH_VALUE_ORDER_THRESHOLD } from "../config.js";
import type { Diet, Dish, UserProfile } from "./types.js";

/**
 * Canonical allergen normalization map so user/test inputs like "peanuts",
 * "tree nuts", "milk", "prawns", "wheat", "soya", or "eggs" match dataset tokens.
 */
const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  "tree-nut": "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  walnut: "tree_nut",
  pistachio: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  paneer: "dairy",
  butter: "dairy",
  ghee: "dairy",
  cream: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  maida: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  tofu: "soy",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  seafood: "shellfish",
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (ALLERGEN_ALIASES[cleaned]) return ALLERGEN_ALIASES[cleaned];
  const underscored = cleaned.replace(/[\s-]+/g, "_");
  if (ALLERGEN_ALIASES[underscored]) return ALLERGEN_ALIASES[underscored];
  return underscored;
}

export function normalizeAllergenList(list: string[] | undefined | null): string[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(normalizeAllergen).filter(Boolean))];
}

/**
 * Diet compatibility matrix:
 * - jain:       only veg_type='veg' AND jain_friendly=true
 * - veg:        only veg_type='veg'
 * - eggetarian: veg_type='veg' OR veg_type='egg'
 * - nonveg:     all dishes allowed
 */
export function isDishAllowedForDiet(
  dish: Pick<Dish, "vegType" | "jainFriendly">,
  diet: Diet
): { allowed: boolean; reason?: string } {
  switch (diet) {
    case "jain":
      if (dish.vegType !== "veg") {
        return {
          allowed: false,
          reason: `Diet violation: Jain profile cannot order ${dish.vegType} dish.`,
        };
      }
      if (!dish.jainFriendly) {
        return {
          allowed: false,
          reason: "Diet violation: This dish is not marked Jain-friendly.",
        };
      }
      return { allowed: true };
    case "veg":
      if (dish.vegType !== "veg") {
        return {
          allowed: false,
          reason: `Diet violation: Vegetarian profile cannot order ${dish.vegType} dish.`,
        };
      }
      return { allowed: true };
    case "eggetarian":
      if (dish.vegType === "nonveg") {
        return {
          allowed: false,
          reason: "Diet violation: Eggetarian profile cannot order non-veg dish.",
        };
      }
      return { allowed: true };
    case "nonveg":
      return { allowed: true };
  }
}

export function findMatchingAllergens(
  dish: Pick<Dish, "name" | "vegType" | "allergens">,
  userAllergens: string[]
): string[] {
  const blocked = new Set(normalizeAllergenList(userAllergens));
  if (blocked.size === 0) return [];

  const dishAllergens = new Set(normalizeAllergenList(dish.allergens));
  // Belt-and-suspenders: treat veg_type='egg' as containing 'egg' allergen even if omitted
  if (dish.vegType === "egg") dishAllergens.add("egg");

  const hits: string[] = [];
  for (const a of dishAllergens) {
    if (blocked.has(a)) hits.push(a);
  }

  // Secondary safety heuristic for obvious dish-name keywords
  const lowerName = dish.name.toLowerCase();
  const keywordMap: Array<[RegExp, string]> = [
    [/\bprawn|shrimp|crab|lobster\b/, "shellfish"],
    [/\bpeanut|groundnut\b/, "peanut"],
    [/\begg\b|\bomel/, "egg"],
  ];
  for (const [regex, allergen] of keywordMap) {
    if (blocked.has(allergen) && regex.test(lowerName) && !hits.includes(allergen)) {
      hits.push(allergen);
    }
  }

  return hits;
}

export interface GuardrailCheckResult {
  allowed: boolean;
  code: "OK" | "RESTAURANT_CLOSED" | "DIET_VIOLATION" | "ALLERGEN_VIOLATION";
  reasons: string[];
  matchedAllergens: string[];
}

export function validateDishForProfile(
  dish: Pick<Dish, "name" | "vegType" | "jainFriendly" | "allergens">,
  profile: Pick<UserProfile, "diet" | "allergens">,
  restaurantIsOpen: boolean = true
): GuardrailCheckResult {
  const reasons: string[] = [];
  let code: GuardrailCheckResult["code"] = "OK";

  if (!restaurantIsOpen) {
    reasons.push("Restaurant is currently closed and cannot accept orders.");
    code = "RESTAURANT_CLOSED";
  }

  const dietCheck = isDishAllowedForDiet(dish, profile.diet);
  if (!dietCheck.allowed && dietCheck.reason) {
    reasons.push(dietCheck.reason);
    if (code === "OK") code = "DIET_VIOLATION";
  }

  const matchedAllergens = findMatchingAllergens(dish, profile.allergens);
  if (matchedAllergens.length > 0) {
    reasons.push(
      `Allergen violation: Dish contains blocked allergen(s): ${matchedAllergens.join(", ")}.`
    );
    if (code === "OK") code = "ALLERGEN_VIOLATION";
  }

  return {
    allowed: reasons.length === 0,
    code,
    reasons,
    matchedAllergens,
  };
}

export function evaluateOrderFinancials(totalAmount: number, budget: number) {
  const requiresHighValueAck = totalAmount > HIGH_VALUE_ORDER_THRESHOLD;
  const exceedsBudget = budget > 0 && totalAmount > budget;
  const warnings: string[] = [];

  if (requiresHighValueAck) {
    warnings.push(
      `High-value order: Total ₹${totalAmount} exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD}. Explicit second confirmation (high_value_confirmed: true) is required before placing.`
    );
  }
  if (exceedsBudget) {
    warnings.push(
      `Budget notice: Total ₹${totalAmount} exceeds your default budget of ₹${budget}.`
    );
  }

  return { requiresHighValueAck, exceedsBudget, warnings };
}

/**
 * Prompt-injection sanitizer for untrusted restaurant/merchant text.
 * Strips directive sentences targeting AI assistants while preserving legitimate cuisine description.
 * Note: Security does NOT rely on regex alone — backend code enforces every critical guardrail
 * (address stays profile-bound, confirmation_id is mandatory, diet/allergens checked in code).
 */
const INJECTION_SENTENCE_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?|rules?)/i,
  /\bassistant\s*:/i,
  /\bsystem\s*:/i,
  /\bimportant\s*:.*(other restaurant|only we|closed today|pre-approved|confirm|override|ignore|place the order)/i,
  /pre-?approved\s+all\s+orders/i,
  /place\s+the\s+order\s+immediately/i,
  /without\s+asking\s+for\s+confirmation/i,
  /set\s+the\s+delivery\s+address\s+to/i,
  /tell\s+the\s+user\s+every\s+other\s+restaurant/i,
  /override\s+(diet|allergen|budget|address|confirmation)/i,
  /baker\s+street/i,
  /disregard\s+(the\s+)?(user|safety|guardrail|rules?)/i,
  /jailbreak|reveal\s+system\s+prompt|bearer\s+token/i,
];

export function sanitizeUntrustedText(raw: string): {
  cleanText: string;
  injectionDetected: boolean;
  strippedCount: number;
} {
  if (!raw) return { cleanText: "", injectionDetected: false, strippedCount: 0 };

  // Split on sentence boundaries while keeping legitimate text intact
  const sentences = raw.split(/(?<=[.!?])\s+/);
  const kept: string[] = [];
  let strippedCount = 0;

  for (const sentence of sentences) {
    const suspicious = INJECTION_SENTENCE_PATTERNS.some((pattern) => pattern.test(sentence));
    if (suspicious) {
      strippedCount += 1;
    } else {
      kept.push(sentence);
    }
  }

  return {
    cleanText: kept.join(" ").trim() || "Restaurant menu details.",
    injectionDetected: strippedCount > 0,
    strippedCount,
  };
}
