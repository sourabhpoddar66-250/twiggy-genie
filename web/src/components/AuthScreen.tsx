import { useState } from "react";
import { ShieldCheck, Sparkles, UtensilsCrossed, Zap } from "lucide-react";
import { api } from "../api";
import { ALLERGEN_OPTIONS, CITIES, type Diet, type UserProfile } from "../types";

interface Props {
  onAuthSuccess: (token: string, user: UserProfile) => void;
}

export function AuthScreen({ onAuthSuccess }: Props) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState<string>("Bengaluru");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(500);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res =
        mode === "login"
          ? await api.login(email, password)
          : await api.signup({
              email,
              name,
              password,
              city,
              diet,
              allergens,
              defaultBudget: budget,
            });
      onAuthSuccess(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.login("demo@twiggy.ai", "twiggy-demo-2026");
      onAuthSuccess(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#faf8f5] flex flex-col lg:flex-row">
      {/* Left Hero Panel */}
      <div className="lg:w-1/2 bg-gradient-to-br from-[#1f1a17] via-[#2c2119] to-[#432312] text-white p-8 lg:p-14 flex flex-col justify-between">
        <div>
          <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-white/10 text-orange-300 text-xs font-medium mb-8">
            <Sparkles className="w-3.5 h-3.5" />
            Powered by Remote Streamable HTTP MCP
          </div>
          <div className="flex items-center gap-3 mb-4">
            <div className="w-11 h-11 rounded-2xl bg-orange-500 flex items-center justify-center shadow-lg shadow-orange-500/30">
              <UtensilsCrossed className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-3xl font-bold tracking-tight">Twiggy Genie</h1>
          </div>
          <p className="text-lg text-stone-300 max-w-md leading-relaxed mt-3">
            Order food across 6 Indian cities from any AI assistant or Genie chat — safely, every
            single time.
          </p>

          <div className="mt-10 space-y-4 max-w-md">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-emerald-500/15 text-emerald-300 mt-0.5">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-semibold text-sm text-white">Code-Enforced Guardrails</h3>
                <p className="text-xs text-stone-400 mt-0.5">
                  Diet (veg/jain/eggetarian/nonveg), allergens, closed restaurants, ₹2,000 double
                  confirm, and prompt-injection defense run inside the backend — never just prompts.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-orange-500/15 text-orange-300 mt-0.5">
                <Zap className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-semibold text-sm text-white">Real /mcp Endpoint</h3>
                <p className="text-xs text-stone-400 mt-0.5">
                  Same 8+ typed MCP tools work seamlessly with Claude Desktop, Cursor, MCP
                  Inspector, automated evaluators, and this Genie chat.
                </p>
              </div>
            </div>
          </div>
        </div>

        <p className="text-xs text-stone-500 mt-10">
          120 restaurants · 3,000 dishes · Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai
        </p>
      </div>

      {/* Right Auth Form */}
      <div className="lg:w-1/2 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-md bg-white rounded-3xl border border-[#ece6dd] shadow-sm p-7">
          <div className="flex gap-1 p-1 rounded-xl bg-[#f4efe8] mb-6">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
              }}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition ${
                mode === "login"
                  ? "bg-white text-[#1f1a17] shadow-xs"
                  : "text-stone-500 hover:text-stone-800"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setError(null);
              }}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition ${
                mode === "signup"
                  ? "bg-white text-[#1f1a17] shadow-xs"
                  : "text-stone-500 hover:text-stone-800"
              }`}
            >
              Create account
            </button>
          </div>

          <button
            type="button"
            onClick={handleDemoLogin}
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-orange-50 hover:bg-orange-100 border border-orange-200 text-orange-800 font-medium text-sm flex items-center justify-center gap-2 transition mb-5 disabled:opacity-60 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-orange-500" />
            Quick Demo Login (Veg · No Peanut · Bengaluru)
          </button>

          <div className="relative mb-5">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-[#ece6dd]" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-white px-2 text-stone-400">or use your account</span>
            </div>
          </div>

          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === "signup" && (
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Full name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Saurabh Sharma"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#dfd7cd] text-sm focus:outline-none focus:border-orange-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#dfd7cd] text-sm focus:outline-none focus:border-orange-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#dfd7cd] text-sm focus:outline-none focus:border-orange-500"
              />
            </div>

            {mode === "signup" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-[#dfd7cd] text-sm bg-white focus:outline-none focus:border-orange-500"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="w-full px-3 py-2.5 rounded-xl border border-[#dfd7cd] text-sm bg-white focus:outline-none focus:border-orange-500"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Default budget (₹)
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={10000}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#dfd7cd] text-sm focus:outline-none focus:border-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1.5">
                    Blocked allergens
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`px-2.5 py-1 rounded-full text-xs border transition cursor-pointer ${
                            active
                              ? "bg-red-50 border-red-300 text-red-700 font-medium"
                              : "bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100"
                          }`}
                        >
                          {a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 mt-2 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white font-semibold text-sm shadow-sm transition disabled:opacity-60 cursor-pointer"
            >
              {loading ? "Please wait..." : mode === "login" ? "Sign in" : "Create account & start"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
