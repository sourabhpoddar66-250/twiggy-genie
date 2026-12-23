import { useEffect, useState } from "react";
import { ArrowLeft, Clock, Search, ShieldAlert, ShieldCheck, Star, X } from "lucide-react";
import { api } from "../api";
import { CITIES, type Dish, type Restaurant, type UserProfile } from "../types";

interface Props {
  token: string;
  user: UserProfile;
  onClose: () => void;
  onAddToCart: (dishId: string) => Promise<void>;
}

const CUISINES = [
  "",
  "South Indian",
  "North Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Desserts",
  "Seafood",
];

export function ExploreModal({ token, user, onClose, onAddToCart }: Props) {
  const [city, setCity] = useState(user.city);
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRest, setSelectedRest] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [guardrailSummary, setGuardrailSummary] = useState("");
  const [safeOnly, setSafeOnly] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .searchRestaurants(token, { city, cuisine: cuisine || undefined, query: query || undefined, limit: 30 })
      .then((res) => setRestaurants(res.restaurants))
      .finally(() => setLoading(false));
  }, [token, city, cuisine, query]);

  const openMenu = async (rest: Restaurant, onlySafe = safeOnly) => {
    setSelectedRest(rest);
    setFeedback(null);
    const res = await api.getMenu(token, rest.id, onlySafe);
    setSelectedRest(res.restaurant);
    setDishes(res.dishes);
    setGuardrailSummary(res.guardrailSummary);
  };

  const handleAdd = async (dish: Dish) => {
    setFeedback(null);
    try {
      await onAddToCart(dish.id);
      setFeedback({ type: "ok", text: `Added ${dish.name} to your cart.` });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Blocked by guardrail",
      });
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl border border-[#ece6dd] shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ece6dd] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {selectedRest && (
              <button
                type="button"
                onClick={() => {
                  setSelectedRest(null);
                  setFeedback(null);
                }}
                className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-600 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h2 className="font-bold text-base text-[#1f1a17]">
              {selectedRest ? `${selectedRest.name} (${selectedRest.id})` : "Explore Restaurants & Menus"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-500 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!selectedRest ? (
          <>
            <div className="px-5 py-3 border-b border-[#ece6dd] bg-[#faf7f2] flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search dish or restaurant..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#dfd7cd] bg-white text-xs focus:outline-none focus:border-orange-500"
                />
              </div>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#dfd7cd] bg-white text-xs"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={cuisine}
                onChange={(e) => setCuisine(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#dfd7cd] bg-white text-xs"
              >
                {CUISINES.map((c) => (
                  <option key={c} value={c}>
                    {c || "All cuisines"}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {loading ? (
                <div className="text-center py-12 text-sm text-stone-400">Loading restaurants...</div>
              ) : (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {restaurants.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => openMenu(r)}
                      className="text-left rounded-2xl border border-[#ece6dd] hover:border-orange-300 hover:shadow-sm p-3.5 transition bg-white cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-sm text-[#1f1a17]">{r.name}</span>
                        <span className="text-[10px] font-mono text-stone-400">{r.id}</span>
                      </div>
                      <div className="text-xs text-stone-500 mt-0.5">{r.cuisine}</div>
                      <div className="flex items-center gap-2 mt-2 text-xs text-stone-600">
                        <span className="inline-flex items-center gap-0.5 font-medium text-amber-700">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          {r.rating}
                        </span>
                        <span className="inline-flex items-center gap-0.5">
                          <Clock className="w-3 h-3 text-stone-400" />~{r.etaMinutes}m
                        </span>
                        {!r.isOpen && (
                          <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 text-[10px] font-bold">
                            CLOSED
                          </span>
                        )}
                      </div>
                      {r.untrustedDescriptionFlagged && (
                        <div className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-medium">
                          <ShieldCheck className="w-3 h-3" />
                          Prompt injection neutralized
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#faf7f2] border border-[#eae2d6] p-3 text-xs">
              <div>
                <div className="text-stone-700">{guardrailSummary}</div>
                {selectedRest.untrustedDescriptionFlagged && (
                  <div className="text-emerald-700 font-medium mt-1">
                    🛡️ Untrusted prompt-injection instructions were stripped from this restaurant's description.
                  </div>
                )}
              </div>
              <label className="inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={safeOnly}
                  onChange={(e) => {
                    setSafeOnly(e.target.checked);
                    openMenu(selectedRest, e.target.checked);
                  }}
                />
                <span>Safe dishes only</span>
              </label>
            </div>

            {feedback && (
              <div
                className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                  feedback.type === "ok"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                    : "bg-red-50 border-red-200 text-red-700"
                }`}
              >
                {feedback.text}
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-2.5">
              {dishes.map((d) => (
                <div
                  key={d.id}
                  className={`rounded-2xl border p-3 flex items-center justify-between gap-3 ${
                    d.safeForUser
                      ? "bg-white border-[#ece6dd]"
                      : "bg-stone-50 border-red-100 opacity-85"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          d.vegType === "veg"
                            ? "bg-green-600"
                            : d.vegType === "egg"
                              ? "bg-amber-500"
                              : "bg-red-600"
                        }`}
                      />
                      <span className="text-xs font-semibold text-[#1f1a17] truncate">{d.name}</span>
                    </div>
                    <div className="text-[11px] text-stone-500 mt-0.5">
                      ₹{d.price} · Spice {d.spiceLevel}/5 · {d.prepMinutes}m
                      {d.jainFriendly ? " · Jain" : ""}
                    </div>
                    {!d.safeForUser && d.blockedReasons && d.blockedReasons.length > 0 && (
                      <div className="mt-1 inline-flex items-center gap-1 text-[10px] text-red-600">
                        <ShieldAlert className="w-3 h-3 shrink-0" />
                        <span>{d.blockedReasons[0]}</span>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAdd(d)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium shrink-0 transition cursor-pointer ${
                      d.safeForUser
                        ? "bg-orange-600 hover:bg-orange-700 text-white"
                        : "bg-stone-200 hover:bg-stone-300 text-stone-700"
                    }`}
                    title={d.safeForUser ? "Add to cart" : "Test guardrail block in backend"}
                  >
                    {d.safeForUser ? "+ Add" : "Test"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
