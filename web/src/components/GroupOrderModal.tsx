import { useEffect, useState } from "react";
import { Check, Copy, Link2, Users, X } from "lucide-react";
import { api } from "../api";
import type { CartView, Restaurant, UserProfile } from "../types";

interface Props {
  token: string;
  user: UserProfile;
  initialGroupId?: string | null;
  onClose: () => void;
  onImported: (cart: CartView, summary: string) => void;
}

export function GroupOrderModal({ token, user, initialGroupId, onClose, onImported }: Props) {
  const [groupId, setGroupId] = useState(initialGroupId || "");
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedRestId, setSelectedRestId] = useState("");
  const [title, setTitle] = useState("");
  const [group, setGroup] = useState<Awaited<ReturnType<typeof api.getGroupOrder>>["groupOrder"] | null>(null);
  const [friendName, setFriendName] = useState("");
  const [friendDishId, setFriendDishId] = useState("");
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    api.searchRestaurants(token, { city: user.city, open_only: true, limit: 15 }).then((res) => {
      setRestaurants(res.restaurants);
      if (res.restaurants[0]) setSelectedRestId(res.restaurants[0].id);
    });
  }, [token, user.city]);

  useEffect(() => {
    if (groupId) {
      api
        .getGroupOrder(groupId)
        .then((res) => {
          setGroup(res.groupOrder);
          if (res.groupOrder.menu[0]) setFriendDishId(res.groupOrder.menu[0].id);
        })
        .catch(() => setMsg("Group order not found."));
    }
  }, [groupId]);

  const handleCreate = async () => {
    if (!selectedRestId) return;
    setMsg(null);
    const res = await api.createGroupOrder(token, selectedRestId, title || undefined);
    setGroupId(res.groupOrder.id);
    setMsg("Group order created! Share the link with friends.");
  };

  const handleAddFriendItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!group || !friendName.trim() || !friendDishId) return;
    await api.addGroupOrderItem(group.id, {
      participantName: friendName.trim(),
      dishId: friendDishId,
      quantity: 1,
    });
    const refreshed = await api.getGroupOrder(group.id);
    setGroup(refreshed.groupOrder);
    setFriendName("");
    setMsg("Added item to group order!");
  };

  const handleImport = async () => {
    if (!group) return;
    const res = await api.importGroupOrder(token, group.id);
    const note =
      res.skipped.length > 0
        ? `Imported ${res.added.length} safe item(s); skipped ${res.skipped.length} due to diet/allergen guardrails.`
        : `Imported all ${res.added.length} group item(s) into your cart!`;
    onImported(res.cart, note);
    onClose();
  };

  const shareUrl = group ? `${window.location.origin}/?group=${group.id}` : "";

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl border border-[#ece6dd] shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ece6dd] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-orange-600" />
            <h2 className="font-bold text-base text-[#1f1a17]">Group Order</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-500 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {msg && (
            <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
              {msg}
            </div>
          )}

          {!group ? (
            <div className="space-y-3">
              <p className="text-xs text-stone-500">
                Create a shared link so friends can add their dishes. When you import into your cart,
                guardrails still protect your account.
              </p>
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Group title</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Friday Team Lunch"
                  className="w-full px-3 py-2 rounded-xl border border-[#dfd7cd] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  Pick open restaurant ({user.city})
                </label>
                <select
                  value={selectedRestId}
                  onChange={(e) => setSelectedRestId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#dfd7cd] text-sm bg-white"
                >
                  {restaurants.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · {r.cuisine} (★{r.rating})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={handleCreate}
                className="w-full py-2.5 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white text-sm font-semibold cursor-pointer"
              >
                Create Shareable Group Order
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl bg-orange-50/70 border border-orange-200 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-sm text-[#1f1a17]">{group.title}</div>
                  <span className="text-[11px] font-mono text-orange-700">{group.id}</span>
                </div>
                <div className="text-xs text-stone-600">{group.restaurantName}</div>
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={shareUrl}
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-orange-200 text-[11px] font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(shareUrl);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>

              <form onSubmit={handleAddFriendItem} className="space-y-2">
                <div className="text-xs font-semibold text-stone-700 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-orange-600" />
                  Add a friend's dish
                </div>
                <div className="flex gap-2">
                  <input
                    required
                    value={friendName}
                    onChange={(e) => setFriendName(e.target.value)}
                    placeholder="Friend name"
                    className="w-1/3 px-3 py-2 rounded-xl border border-[#dfd7cd] text-xs"
                  />
                  <select
                    value={friendDishId}
                    onChange={(e) => setFriendDishId(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl border border-[#dfd7cd] text-xs bg-white"
                  >
                    {group.menu.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} (₹{d.price})
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  className="w-full py-2 rounded-xl bg-[#f4efe8] hover:bg-[#e7ded2] text-[#1f1a17] text-xs font-semibold cursor-pointer"
                >
                  + Add Item to Group
                </button>
              </form>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-stone-700">
                  Items ({group.items.length})
                </div>
                {group.items.length === 0 ? (
                  <p className="text-xs text-stone-400">No items added yet.</p>
                ) : (
                  group.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex justify-between text-xs rounded-xl border border-[#ece6dd] px-3 py-2"
                    >
                      <span>
                        <strong>{item.participantName}:</strong> {item.quantity}× {item.dishName}
                      </span>
                      <span className="font-medium">₹{item.unitPrice * item.quantity}</span>
                    </div>
                  ))
                )}
              </div>

              {group.items.length > 0 && group.hostUserId === user.id && (
                <button
                  type="button"
                  onClick={handleImport}
                  className="w-full py-2.5 rounded-xl bg-[#1f1a17] hover:bg-black text-white text-xs font-semibold cursor-pointer"
                >
                  Import Safe Group Items into My Cart
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
