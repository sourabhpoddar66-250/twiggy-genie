export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const ALLERGENS = [
  "gluten",
  "tree_nut",
  "peanut",
  "soy",
  "dairy",
  "egg",
  "shellfish",
] as const;

export type Allergen = (typeof ALLERGENS)[number];

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  defaultBudget: number;
  isEval: boolean;
  createdAt?: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rawDescription?: string;
  untrustedDescriptionFlagged?: boolean;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  distanceKm?: number;
  etaMinutes?: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  restaurantName?: string;
  restaurantIsOpen?: boolean;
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
  prepMinutes: number;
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
  cart: CartView;
  deliveryAddress: string;
  requiresHighValueAck: boolean;
  exceedsBudget: boolean;
  warnings: string[];
  message: string;
}

export interface OrderItemRecord {
  dishId: string;
  dishName: string;
  unitPrice: number;
  quantity: number;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
}

export interface OrderRecord {
  id: string;
  userId: string;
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
  updatedAt: string;
  cancelledAt: string | null;
  canCancel: boolean;
  items: OrderItemRecord[];
  statusHistory: Array<{ status: OrderStatus; completed: boolean; active: boolean; etaSeconds?: number }>;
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
