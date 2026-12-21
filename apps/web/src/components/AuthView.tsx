import React, { useState } from "react";
import { ShieldCheck, Sparkles, UtensilsCrossed } from "lucide-react";
import {
  COMMON_ALLERGENS,
  SUPPORTED_CITIES,
  type Diet,
  type UserProfile,
} from "../types";
import { extractApiError, login, signup } from "../lib/api";

interface AuthViewProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
}

const DIET_OPTIONS: { value: Diet; label: string; desc: string }[] = [
  { value: "jain", label: "Jain", desc: "Strict Jain-friendly veg" },
  { value: "veg", label: "Veg", desc: "Vegetarian only" },
  { value: "eggetarian", label: "Eggetarian", desc: "Veg + egg dishes" },
  { value: "nonveg", label: "Non-Veg", desc: "All dishes" },
];

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState<string>("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(500);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (item: string) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === "login"
          ? await login(email, password)
          : await signup({
              email,
              password,
              name: name || email.split("@")[0],
              city,
              address: address.trim() || undefined,
              diet,
              allergens,
              default_budget: budget,
            });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFFBF7] px-4 py-8 lg:flex lg:items-center lg:justify-center">
      <div className="mx-auto grid w-full max-w-5xl gap-8 lg:grid-cols-12 lg:items-center">
        {/* Left brand showcase */}
        <div className="space-y-6 lg:col-span-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-700">
            <Sparkles className="h-3.5 w-3.5" />
            Powered by MCP + Google ADK
          </div>

          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-lg shadow-orange-500/25">
              <UtensilsCrossed className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-3xl font-extrabold tracking-tight text-stone-900">
                Twiggy Genie
              </h1>
              <p className="text-sm text-stone-500">
                Order food safely with AI across 6 Indian cities
              </p>
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-stone-200/80 bg-white p-5 shadow-sm">
            <FeatureRow
              title="Diet & allergen guardrails in code"
              body="Blocked at the MCP backend level — never just a prompt."
            />
            <FeatureRow
              title="Confirmation-gated checkout"
              body="Single-use cart-bound confirmation IDs + extra check above ₹2,000."
            />
            <FeatureRow
              title="Prompt-injection resilient"
              body="Sanitized in both the MCP server and ADK after_tool_callback."
            />
          </div>
        </div>

        {/* Right auth card */}
        <div className="lg:col-span-7">
          <div className="rounded-3xl border border-stone-200/80 bg-white p-6 shadow-xl shadow-stone-900/5 sm:p-8">
            <div className="mb-6 flex rounded-xl bg-stone-100 p-1">
              {(["signup", "login"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setMode(tab);
                    setError(null);
                  }}
                  className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                    mode === tab
                      ? "bg-white text-stone-900 shadow-sm"
                      : "text-stone-500 hover:text-stone-800"
                  }`}
                >
                  {tab === "signup" ? "Create account" : "Log in"}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "signup" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-stone-600">
                      Full name
                    </span>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Riya Sharma"
                      className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-stone-600">
                      City
                    </span>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                    >
                      {SUPPORTED_CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-stone-600">
                    Email
                  </span>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-stone-600">
                    Password
                  </span>
                  <input
                    required
                    type="password"
                    minLength={mode === "signup" ? 6 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 6 characters"
                    className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                  />
                </label>
              </div>

              {mode === "signup" && (
                <>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <label className="block sm:col-span-2">
                      <span className="mb-1 block text-xs font-semibold text-stone-600">
                        Delivery address (optional)
                      </span>
                      <input
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder={`Defaults to ${city} center`}
                        className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-semibold text-stone-600">
                        Default budget (₹)
                      </span>
                      <input
                        type="number"
                        min={100}
                        max={50000}
                        value={budget}
                        onChange={(e) => setBudget(Number(e.target.value) || 500)}
                        className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                      />
                    </label>
                  </div>

                  <div>
                    <span className="mb-1.5 block text-xs font-semibold text-stone-600">
                      Diet preference
                    </span>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {DIET_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setDiet(opt.value)}
                          className={`rounded-xl border px-3 py-2 text-left transition ${
                            diet === opt.value
                              ? "border-orange-500 bg-orange-50 ring-1 ring-orange-500"
                              : "border-stone-200 hover:border-stone-300"
                          }`}
                        >
                          <div className="text-xs font-bold text-stone-900">
                            {opt.label}
                          </div>
                          <div className="text-[11px] text-stone-500">
                            {opt.desc}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="mb-1.5 block text-xs font-semibold text-stone-600">
                      Allergens to strictly block
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {COMMON_ALLERGENS.map((item) => {
                        const active = allergens.includes(item);
                        return (
                          <button
                            key={item}
                            type="button"
                            onClick={() => toggleAllergen(item)}
                            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                              active
                                ? "border-rose-300 bg-rose-50 text-rose-700"
                                : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
                            }`}
                          >
                            {item.replace("_", " ")}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-orange-500 py-3 text-sm font-bold text-white shadow-md shadow-orange-500/20 transition hover:bg-orange-600 disabled:opacity-60"
              >
                {loading
                  ? "Please wait..."
                  : mode === "signup"
                    ? "Start ordering with Genie"
                    : "Log in"}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

function FeatureRow({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex items-start gap-3">
      <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
      <div>
        <div className="text-sm font-semibold text-stone-900">{title}</div>
        <div className="text-xs text-stone-500">{body}</div>
      </div>
    </div>
  );
}
