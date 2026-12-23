import { useCallback, useEffect, useRef, useState } from "react";
import { api, streamChatMessage, subscribeOrderStream } from "./api";
import { AuthScreen } from "./components/AuthScreen";
import { CartPanel } from "./components/CartPanel";
import { ChatPanel } from "./components/ChatPanel";
import { ExploreModal } from "./components/ExploreModal";
import { GroupOrderModal } from "./components/GroupOrderModal";
import { Header } from "./components/Header";
import { ProfileModal } from "./components/ProfileModal";
import type {
  CartView,
  ChatMessage,
  ContextualSuggestion,
  OrderPreview,
  OrderRecord,
  ToolTraceEntry,
  UserProfile,
  UsualSuggestion,
} from "./types";

const TOKEN_STORAGE_KEY = "twiggy_genie_token";

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_STORAGE_KEY));
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [llmEngine, setLlmEngine] = useState("deterministic-mcp");

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [usual, setUsual] = useState<UsualSuggestion | null>(null);
  const [suggestion, setSuggestion] = useState<ContextualSuggestion | null>(null);
  const [loadingCart, setLoadingCart] = useState(false);

  const [showExplore, setShowExplore] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showGroup, setShowGroup] = useState(false);
  const [groupLinkId, setGroupLinkId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("group");
  });

  const streamsRef = useRef<Map<string, () => void>>(new Map());

  const attachOrderStream = useCallback(
    (authToken: string, orderId: string) => {
      if (streamsRef.current.has(orderId)) return;
      const close = subscribeOrderStream(authToken, orderId, (updated) => {
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === updated.id);
          return exists
            ? prev.map((o) => (o.id === updated.id ? updated : o))
            : [updated, ...prev];
        });
        setMessages((prev) =>
          prev.map((m) => (m.order?.id === updated.id ? { ...m, order: updated } : m))
        );
        if (updated.status === "DELIVERED" || updated.status === "CANCELLED") {
          streamsRef.current.get(orderId)?.();
          streamsRef.current.delete(orderId);
        }
      });
      streamsRef.current.set(orderId, close);
    },
    []
  );

  const loadWorkspaceData = useCallback(
    async (authToken: string) => {
      const [cartRes, ordersRes, usualRes, histRes, suggRes, healthRes] = await Promise.all([
        api.getCart(authToken),
        api.listOrders(authToken),
        api.getUsual(authToken).catch(() => ({ usual: null })),
        api.getChatHistory(authToken).catch(() => ({ messages: [] })),
        api.getSuggestions(authToken).catch(() => null),
        api.health().catch(() => null),
      ]);

      setCart(cartRes.cart);
      setOrders(ordersRes.orders);
      setUsual(usualRes.usual);
      setSuggestion(suggRes);
      if (healthRes) setLlmEngine(healthRes.llmEngine);

      setMessages(
        histRes.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          toolTrace: m.metadata?.toolTrace as ToolTraceEntry[] | undefined,
          preview: m.metadata?.preview as OrderPreview | undefined,
          order: m.metadata?.order as OrderRecord | undefined,
          engine: m.metadata?.engine as string | undefined,
          latencyMs: m.metadata?.latencyMs as number | undefined,
        }))
      );

      for (const o of ordersRes.orders) {
        if (o.status !== "DELIVERED" && o.status !== "CANCELLED") {
          attachOrderStream(authToken, o.id);
        }
      }
    },
    [attachOrderStream]
  );

  useEffect(() => {
    const streams = streamsRef.current;
    if (!token) {
      setBooting(false);
      return;
    }
    api
      .getProfile(token)
      .then(async (res) => {
        setUser(res.user);
        await loadWorkspaceData(token);
        if (groupLinkId) setShowGroup(true);
      })
      .catch(() => {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        setToken(null);
      })
      .finally(() => setBooting(false));

    return () => {
      streams.forEach((fn) => fn());
      streams.clear();
    };
  }, [token, loadWorkspaceData, groupLinkId]);

  const handleAuthSuccess = async (newToken: string, newUser: UserProfile) => {
    localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
    await loadWorkspaceData(newToken);
    if (groupLinkId) setShowGroup(true);
  };

  const handleLogout = async () => {
    if (token) await api.logout(token).catch(() => {});
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    streamsRef.current.forEach((fn) => fn());
    streamsRef.current.clear();
    setToken(null);
    setUser(null);
    setMessages([]);
    setCart(null);
    setOrders([]);
  };

  const refreshCartAndOrders = async () => {
    if (!token) return;
    const [cartRes, ordersRes, usualRes] = await Promise.all([
      api.getCart(token),
      api.listOrders(token),
      api.getUsual(token).catch(() => ({ usual: null })),
    ]);
    setCart(cartRes.cart);
    setOrders(ordersRes.orders);
    setUsual(usualRes.usual);
  };

  const handleSend = async (text: string) => {
    if (!token || sending) return;
    const userMsg: ChatMessage = {
      id: `local-u-${Date.now()}`,
      role: "user",
      content: text,
    };
    const assistantId = `local-a-${Date.now()}`;
    const placeholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      toolTrace: [],
      streaming: true,
    };

    setMessages((prev) => [...prev, userMsg, placeholder]);
    setSending(true);

    try {
      await streamChatMessage(token, text, (event, data) => {
        if (event === "tool_end") {
          const entry = data as unknown as ToolTraceEntry;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, toolTrace: [...(m.toolTrace ?? []), entry] }
                : m
            )
          );
        } else if (event === "delta") {
          const chunk = String(data.text || "");
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + chunk } : m))
          );
        } else if (event === "preview") {
          const preview = {
            confirmationId: String(data.confirmation_id),
            expiresAt: String(data.expires_at),
            deliveryAddress: String(data.delivery_address),
            requiresHighValueAck: Boolean(data.requires_high_value_ack),
            exceedsBudget: Boolean(data.exceeds_budget),
            warnings: (data.warnings as string[]) ?? [],
            message: String(data.message ?? ""),
            cart: data.cart as OrderPreview["cart"],
          };
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, preview } : m))
          );
        } else if (event === "order") {
          const order = data as unknown as OrderRecord;
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, order } : m))
          );
          if (order.status !== "DELIVERED" && order.status !== "CANCELLED") {
            attachOrderStream(token, order.id);
          }
        } else if (event === "done") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    id: String(data.id || assistantId),
                    content: String(data.reply || m.content),
                    toolTrace: (data.toolTrace as ToolTraceEntry[]) ?? m.toolTrace,
                    preview: (data.preview as OrderPreview) ?? m.preview,
                    order: (data.order as OrderRecord) ?? m.order,
                    engine: String(data.engine || ""),
                    latencyMs: Number(data.latencyMs || 0),
                    streaming: false,
                  }
                : m
            )
          );
        } else if (event === "error") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, content: `Error: ${data.error}`, streaming: false }
                : m
            )
          );
        }
      });
      await refreshCartAndOrders();
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: `Sorry, something went wrong: ${err instanceof Error ? err.message : "Unknown error"}`,
                streaming: false,
              }
            : m
        )
      );
    } finally {
      setSending(false);
    }
  };

  const handleConfirmOrder = async (preview: OrderPreview, highValueConfirmed: boolean) => {
    if (!token) return;
    try {
      const res = await api.placeOrder(token, preview.confirmationId, highValueConfirmed);
      const placed = res.order;
      setMessages((prev) => [
        ...prev,
        {
          id: `order-${placed.id}`,
          role: "assistant",
          content: `Order **${placed.id}** confirmed! Delivering to **${placed.deliveryAddress}** in ~${placed.etaMinutes} min.`,
          order: placed,
        },
      ]);
      attachOrderStream(token, placed.id);
      await refreshCartAndOrders();
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: `Could not place order: ${err instanceof Error ? err.message : "Confirmation failed"}`,
        },
      ]);
    }
  };

  const handlePreviewFromCart = async () => {
    if (!token) return;
    try {
      const res = await api.previewOrder(token);
      setMessages((prev) => [
        ...prev,
        {
          id: `prev-${res.preview.confirmationId}`,
          role: "assistant",
          content: `Here's your order preview for **${res.preview.cart.restaurantName}**. Confirm below to place it!`,
          preview: res.preview,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: `Cannot preview order: ${err instanceof Error ? err.message : "Error"}`,
        },
      ]);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!token) return;
    try {
      const res = await api.cancelOrder(token, orderId);
      setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
      setMessages((prev) =>
        prev.map((m) => (m.order?.id === res.order.id ? { ...m, order: res.order } : m))
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : "Cannot cancel order");
    }
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    if (!token) return;
    setLoadingCart(true);
    try {
      const res = await api.updateCartQty(token, dishId, qty);
      setCart(res.cart);
    } finally {
      setLoadingCart(false);
    }
  };

  const handleClearCart = async () => {
    if (!token) return;
    setLoadingCart(true);
    try {
      const res = await api.clearCart(token);
      setCart(res.cart);
    } finally {
      setLoadingCart(false);
    }
  };

  const handleAddFromExplore = async (dishId: string) => {
    if (!token) return;
    const res = await api.addToCart(token, dishId, 1, false);
    setCart(res.cart);
  };

  const handleOrderUsual = async (u: UsualSuggestion) => {
    if (!token) return;
    try {
      const res = await api.addToCart(token, u.dishId, 1, true);
      setCart(res.cart);
      const prevRes = await api.previewOrder(token);
      setMessages((prev) => [
        ...prev,
        {
          id: `usual-${Date.now()}`,
          role: "assistant",
          content: `Added your usual **${u.dishName}** from **${u.restaurantName}**! Ready to confirm?`,
          preview: prevRes.preview,
        },
      ]);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not reorder usual");
    }
  };

  const handleClearChat = async () => {
    if (!token) return;
    await api.clearChatHistory(token);
    setMessages([]);
  };

  if (booting) {
    return (
      <div className="h-screen flex items-center justify-center bg-[#faf8f5] text-stone-500 text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!token || !user) {
    return <AuthScreen onAuthSuccess={handleAuthSuccess} />;
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#faf8f5]">
      <Header
        user={user}
        llmEngine={llmEngine}
        onOpenExplore={() => setShowExplore(true)}
        onOpenProfile={() => setShowProfile(true)}
        onOpenGroup={() => setShowGroup(true)}
        onLogout={handleLogout}
      />

      <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_340px]">
        <div className="min-h-0 h-full overflow-hidden">
          <ChatPanel
            user={user}
            messages={messages}
            sending={sending}
            suggestion={suggestion}
            onSend={handleSend}
            onClearChat={handleClearChat}
            onConfirmOrder={handleConfirmOrder}
            onCancelOrder={handleCancelOrder}
          />
        </div>
        <div className="hidden lg:block min-h-0 h-full overflow-hidden">
          <CartPanel
            cart={cart}
            orders={orders}
            usual={usual}
            loadingCart={loadingCart}
            onUpdateQty={handleUpdateQty}
            onClearCart={handleClearCart}
            onPreviewOrder={handlePreviewFromCart}
            onOrderUsual={handleOrderUsual}
            onCancelOrder={handleCancelOrder}
          />
        </div>
      </main>

      {showExplore && (
        <ExploreModal
          token={token}
          user={user}
          onClose={() => setShowExplore(false)}
          onAddToCart={handleAddFromExplore}
        />
      )}

      {showProfile && (
        <ProfileModal
          token={token}
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={async (updated) => {
            setUser(updated);
            await refreshCartAndOrders();
            const sugg = await api.getSuggestions(token).catch(() => null);
            setSuggestion(sugg);
          }}
        />
      )}

      {showGroup && (
        <GroupOrderModal
          token={token}
          user={user}
          initialGroupId={groupLinkId}
          onClose={() => {
            setShowGroup(false);
            setGroupLinkId(null);
          }}
          onImported={(newCart, summary) => {
            setCart(newCart);
            setMessages((prev) => [
              ...prev,
              { id: `grp-${Date.now()}`, role: "assistant", content: summary },
            ]);
          }}
        />
      )}
    </div>
  );
}
