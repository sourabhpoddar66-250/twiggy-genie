import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShoppingBag,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { CartView, OrderRecord, UsualSuggestion } from "../types";

interface Props {
  cart: CartView | null;
  orders: OrderRecord[];
  usual: UsualSuggestion | null;
  loadingCart: boolean;
  onUpdateQty: (dishId: string, qty: number) => void;
  onClearCart: () => void;
  onPreviewOrder: () => void;
  onOrderUsual: (usual: UsualSuggestion) => void;
  onCancelOrder: (orderId: string) => void;
}

export function CartPanel({
  cart,
  orders,
  usual,
  loadingCart,
  onUpdateQty,
  onClearCart,
  onPreviewOrder,
  onOrderUsual,
  onCancelOrder,
}: Props) {
  const budgetPct = cart && cart.budget > 0 ? Math.min(100, Math.round((cart.total / cart.budget) * 100)) : 0;

  return (
    <aside className="flex flex-col h-full bg-white border-l border-[#ece6dd] min-h-0">
      <div className="px-4 py-3.5 border-b border-[#ece6dd] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-4 h-4 text-orange-600" />
          <h2 className="font-semibold text-sm text-[#1f1a17]">Live Cart</h2>
          {cart && cart.itemCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-orange-100 text-orange-800 text-[10px] font-bold">
              {cart.itemCount}
            </span>
          )}
        </div>
        {cart && cart.items.length > 0 && (
          <button
            type="button"
            onClick={onClearCart}
            className="text-[11px] text-stone-400 hover:text-red-600 flex items-center gap-1 transition cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* G2: Preference memory card */}
        {usual && (
          <div className="rounded-2xl bg-gradient-to-br from-orange-50 to-amber-50/40 border border-orange-200 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-orange-800 mb-1">
              <Sparkles className="w-3.5 h-3.5 text-orange-500" />
              Your usual from {usual.restaurantName}
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#1f1a17] truncate">{usual.dishName}</div>
                <div className="text-[10px] text-stone-500">
                  Ordered {usual.orderCount}× · ₹{usual.price}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOrderUsual(usual)}
                className="px-2.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-medium shrink-0 transition cursor-pointer"
              >
                Reorder
              </button>
            </div>
          </div>
        )}

        {/* Cart items */}
        {!cart || cart.items.length === 0 ? (
          <div className="py-8 text-center">
            <div className="w-11 h-11 mx-auto rounded-2xl bg-[#f7f3ee] flex items-center justify-center text-stone-400 mb-2">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <p className="text-xs font-medium text-stone-600">Your cart is empty</p>
            <p className="text-[11px] text-stone-400 mt-0.5">
              Add items from chat or browse restaurants to get started.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#1f1a17] truncate">{cart.restaurantName}</span>
              {cart.etaMinutes && (
                <span className="inline-flex items-center gap-1 text-stone-500 shrink-0">
                  <Clock className="w-3 h-3" />~{cart.etaMinutes} min
                </span>
              )}
            </div>

            <div className="space-y-2">
              {cart.items.map((item) => (
                <div
                  key={item.dishId}
                  className="rounded-xl border border-[#ece6dd] p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          item.vegType === "veg"
                            ? "bg-green-600"
                            : item.vegType === "egg"
                              ? "bg-amber-500"
                              : "bg-red-600"
                        }`}
                      />
                      <span className="text-xs font-medium text-[#1f1a17] truncate">
                        {item.dishName}
                      </span>
                    </div>
                    <div className="text-[10px] text-stone-500 mt-0.5 pl-3.5">
                      ₹{item.unitPrice} each
                      {item.jainFriendly ? " · Jain" : ""}
                      {item.spiceLevel > 0 ? ` · Spice ${item.spiceLevel}/5` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={loadingCart}
                      onClick={() => onUpdateQty(item.dishId, item.quantity - 1)}
                      className="w-6 h-6 rounded-lg bg-[#f4efe8] hover:bg-[#e7ded2] flex items-center justify-center text-stone-700 cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="text-xs font-semibold w-4 text-center">{item.quantity}</span>
                    <button
                      type="button"
                      disabled={loadingCart}
                      onClick={() => onUpdateQty(item.dishId, item.quantity + 1)}
                      className="w-6 h-6 rounded-lg bg-[#f4efe8] hover:bg-[#e7ded2] flex items-center justify-center text-stone-700 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Budget bar */}
            <div className="rounded-xl bg-[#faf7f2] border border-[#eee7dc] p-2.5 space-y-1.5 text-xs">
              <div className="flex justify-between text-stone-600">
                <span>Subtotal</span>
                <span>₹{cart.subtotal}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Delivery + Packaging + GST</span>
                <span>₹{cart.deliveryFee + cart.packagingFee + cart.gst}</span>
              </div>
              <div className="border-t border-[#e7dfd4] pt-1.5 flex justify-between font-bold text-[#1f1a17]">
                <span>Total</span>
                <span>₹{cart.total}</span>
              </div>
              <div className="pt-1">
                <div className="flex justify-between text-[10px] text-stone-500 mb-1">
                  <span>Budget usage</span>
                  <span className={cart.exceedsBudget ? "text-amber-700 font-semibold" : ""}>
                    ₹{cart.total} / ₹{cart.budget}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-stone-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      cart.requiresHighValueAck
                        ? "bg-red-500"
                        : cart.exceedsBudget
                          ? "bg-amber-500"
                          : "bg-emerald-500"
                    }`}
                    style={{ width: `${budgetPct}%` }}
                  />
                </div>
              </div>
            </div>

            {cart.warnings.map((w, i) => (
              <div
                key={i}
                className="flex items-start gap-1.5 text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-2"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}

            <button
              type="button"
              onClick={onPreviewOrder}
              disabled={loadingCart}
              className="w-full py-2.5 rounded-xl bg-[#1f1a17] hover:bg-black text-white text-xs font-semibold transition disabled:opacity-50 cursor-pointer"
            >
              Preview Order & Get Confirmation ID
            </button>
          </div>
        )}

        {/* Recent & Active Orders */}
        {orders.length > 0 && (
          <div className="pt-3 border-t border-[#ece6dd]">
            <h3 className="text-xs font-semibold text-stone-500 uppercase tracking-wider mb-2.5">
              Recent Orders
            </h3>
            <div className="space-y-2">
              {orders.slice(0, 5).map((o) => (
                <div
                  key={o.id}
                  className="rounded-xl border border-[#ece6dd] p-2.5 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#1f1a17] truncate">{o.restaurantName}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                        o.status === "CANCELLED"
                          ? "bg-red-50 text-red-700"
                          : o.status === "DELIVERED"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-orange-50 text-orange-700"
                      }`}
                    >
                      {o.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-500 flex items-center justify-between">
                    <span>
                      {o.id} · ₹{o.total}
                    </span>
                    {o.canCancel && (
                      <button
                        type="button"
                        onClick={() => onCancelOrder(o.id)}
                        className="text-red-600 hover:underline font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
