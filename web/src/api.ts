import type {
  CartView,
  ContextualSuggestion,
  Diet,
  Dish,
  OrderPreview,
  OrderRecord,
  Restaurant,
  UserProfile,
  UsualSuggestion,
} from "./types";

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "") || "";

export function getApiBase() {
  return API_BASE;
}

export function getMcpUrl() {
  if (API_BASE) return `${API_BASE}/mcp`;
  return `${window.location.origin}/mcp`;
}

async function request<T>(
  path: string,
  token?: string | null,
  init: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.message || data.error || `Request failed (${resp.status})`);
  }
  return data as T;
}

export const api = {
  health: () =>
    request<{
      ok: boolean;
      dbMode: string;
      restaurants: number;
      dishes: number;
      llmEngine: string;
    }>("/health"),

  signup: (payload: {
    email: string;
    name: string;
    password: string;
    city: string;
    diet: Diet;
    allergens: string[];
    defaultBudget: number;
  }) =>
    request<{ token: string; user: UserProfile }>("/api/auth/signup", null, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: UserProfile }>("/api/auth/login", null, {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  logout: (token: string) =>
    request<{ ok: boolean }>("/api/auth/logout", token, { method: "POST" }),

  getProfile: (token: string) => request<{ user: UserProfile }>("/api/profile", token),

  updateProfile: (token: string, payload: Partial<UserProfile>) =>
    request<{ user: UserProfile }>("/api/profile", token, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  searchRestaurants: (token: string, params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "" && v !== false) qs.set(k, String(v));
    });
    return request<{ restaurants: Restaurant[] }>(`/api/restaurants?${qs.toString()}`, token);
  },

  getMenu: (token: string, restaurantId: string, safeOnly = false) =>
    request<{ restaurant: Restaurant; dishes: Dish[]; blockedCount: number; guardrailSummary: string }>(
      `/api/restaurants/${restaurantId}/menu?safe_only=${safeOnly}`,
      token
    ),

  getCart: (token: string) => request<{ cart: CartView }>("/api/cart", token),

  addToCart: (token: string, dishId: string, quantity = 1, replaceCart = false) =>
    request<{ cart: CartView }>("/api/cart/items", token, {
      method: "POST",
      body: JSON.stringify({ dishId, quantity, replaceCart }),
    }),

  updateCartQty: (token: string, dishId: string, quantity: number) =>
    request<{ cart: CartView }>(`/api/cart/items/${dishId}`, token, {
      method: "PUT",
      body: JSON.stringify({ quantity }),
    }),

  clearCart: (token: string) => request<{ cart: CartView }>("/api/cart", token, { method: "DELETE" }),

  previewOrder: (token: string) =>
    request<{ preview: OrderPreview }>("/api/orders/preview", token, { method: "POST" }),

  placeOrder: (token: string, confirmationId: string, highValueConfirmed = false) =>
    request<{ order: OrderRecord }>("/api/orders", token, {
      method: "POST",
      body: JSON.stringify({ confirmationId, highValueConfirmed }),
    }),

  listOrders: (token: string) => request<{ orders: OrderRecord[] }>("/api/orders", token),

  cancelOrder: (token: string, orderId: string) =>
    request<{ order: OrderRecord }>(`/api/orders/${orderId}/cancel`, token, { method: "POST" }),

  getUsual: (token: string) => request<{ usual: UsualSuggestion | null }>("/api/usual", token),

  getSuggestions: (token: string) =>
    request<ContextualSuggestion>("/api/suggestions", token),

  getChatHistory: (token: string) =>
    request<{
      messages: Array<{
        id: string;
        role: "user" | "assistant";
        content: string;
        metadata: Record<string, unknown>;
      }>;
    }>("/api/chat/history", token),

  clearChatHistory: (token: string) =>
    request<{ ok: boolean }>("/api/chat/history", token, { method: "DELETE" }),

  createGroupOrder: (token: string, restaurantId: string, title?: string) =>
    request<{ groupOrder: { id: string; restaurantName: string; title: string } }>(
      "/api/group-orders",
      token,
      { method: "POST", body: JSON.stringify({ restaurantId, title }) }
    ),

  getGroupOrder: (groupId: string) =>
    request<{
      groupOrder: {
        id: string;
        hostUserId: string;
        restaurantId: string;
        restaurantName: string;
        title: string;
        status: string;
        items: Array<{
          id: string;
          participantName: string;
          dishId: string;
          dishName: string;
          unitPrice: number;
          quantity: number;
        }>;
        menu: Array<{
          id: string;
          name: string;
          price: number;
          vegType: string;
          jainFriendly: boolean;
          spiceLevel: number;
        }>;
      };
    }>(`/api/group-orders/${groupId}`),

  addGroupOrderItem: (
    groupId: string,
    payload: { participantName: string; dishId: string; quantity: number }
  ) =>
    request<{ ok: boolean }>(`/api/group-orders/${groupId}/items`, null, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  importGroupOrder: (token: string, groupId: string) =>
    request<{ cart: CartView; added: string[]; skipped: Array<{ dishName: string; reason: string }> }>(
      `/api/group-orders/${groupId}/import-to-cart`,
      token,
      { method: "POST" }
    ),
};

export async function streamChatMessage(
  token: string,
  message: string,
  onEvent: (event: string, data: Record<string, unknown>) => void
): Promise<void> {
  const resp = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ message }),
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => "");
    throw new Error(errText || `Chat stream failed (${resp.status})`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";

    for (const block of blocks) {
      let eventName = "message";
      let dataStr = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        onEvent(eventName, JSON.parse(dataStr) as Record<string, unknown>);
      } catch {
        // Ignore malformed chunk
      }
    }
  }
}

export function subscribeOrderStream(
  token: string,
  orderId: string,
  onOrder: (order: OrderRecord) => void
): () => void {
  const url = `${API_BASE}/api/orders/${orderId}/stream?token=${encodeURIComponent(token)}`;
  const es = new EventSource(url);
  es.onmessage = (ev) => {
    try {
      const order = JSON.parse(ev.data) as OrderRecord;
      onOrder(order);
      if (order.status === "DELIVERED" || order.status === "CANCELLED") {
        es.close();
      }
    } catch {
      // Ignore parse error
    }
  };
  es.onerror = () => {
    es.close();
  };
  return () => es.close();
}
