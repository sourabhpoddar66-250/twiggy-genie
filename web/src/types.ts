export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"] as const;
export const ALLERGEN_OPTIONS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: Diet;
  allergens: string[];
  defaultBudget: number;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  untrustedDescriptionFlagged?: boolean;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  distanceKm?: number;
  etaMinutes?: number;
  matchingDishesCount?: number;
  minDishPrice?: number | null;
}

export interface Dish {
  id: string;
  restaurantId: string;
  restaurantName?: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  etaMinutes?: number;
  safeForUser?: boolean;
  blockedReasons?: string[];
}

export interface CartItem {
  id: string;
  dishId: string;
  dishName: string;
  restaurantId: string;
  restaurantName: string;
  restaurantIsOpen: boolean;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
}

export interface CartView {
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantIsOpen: boolean | null;
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  packagingFee: number;
  gst: number;
  total: number;
  etaMinutes: number | null;
  budget: number;
  exceedsBudget: boolean;
  requiresHighValueAck: boolean;
  warnings: string[];
}

export interface OrderPreview {
  confirmationId: string;
  expiresAt: string;
  deliveryAddress: string;
  requiresHighValueAck: boolean;
  exceedsBudget: boolean;
  warnings: string[];
  message: string;
  cart: CartView;
}

export interface OrderRecord {
  id: string;
  restaurantId: string;
  restaurantName: string;
  status: OrderStatus;
  subtotal: number;
  deliveryFee: number;
  packagingFee: number;
  gst: number;
  total: number;
  etaMinutes: number;
  deliveryAddress: string;
  confirmationId: string;
  placedAt: string;
  canCancel: boolean;
  items: Array<{
    dishId: string;
    dishName: string;
    unitPrice: number;
    quantity: number;
  }>;
  statusHistory: Array<{
    status: OrderStatus;
    completed: boolean;
    active: boolean;
  }>;
}

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  durationMs: number;
  guardrailBlocked?: boolean;
  resultPreview?: unknown;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTrace?: ToolTraceEntry[];
  preview?: OrderPreview;
  order?: OrderRecord;
  engine?: string;
  latencyMs?: number;
  streaming?: boolean;
}

export interface ContextualSuggestion {
  mealPeriod: string;
  weather: { tempC: number; condition: string; isRainy: boolean };
  suggestedCuisine: string;
  tagline: string;
  picks: Array<{
    restaurantId: string;
    restaurantName: string;
    rating: number;
    etaMinutes?: number;
    dishId: string;
    dishName: string;
    price: number;
    spiceLevel: number;
    prompt: string;
  }>;
}

export interface UsualSuggestion {
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  orderCount: number;
  price: number;
}
