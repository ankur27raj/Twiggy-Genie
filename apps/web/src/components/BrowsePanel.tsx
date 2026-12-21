import { useEffect, useState } from "react";
import {
  Clock,
  Flame,
  Plus,
  Search,
  ShieldAlert,
  Star,
  Users,
  X,
} from "lucide-react";
import {
  CUISINES,
  type CartView,
  type Dish,
  type RestaurantSummary,
  type UserProfile,
} from "../types";
import {
  addCartItem,
  createGroupOrder,
  extractApiError,
  getRestaurantMenu,
  searchRestaurants,
} from "../lib/api";
import { DietDot } from "./CartPanel";

interface BrowsePanelProps {
  user: UserProfile;
  onCartUpdated: (cart: CartView) => void;
  onOpenGroupOrder: (groupId: string) => void;
}

export function BrowsePanel({
  user,
  onCartUpdated,
  onOpenGroupOrder,
}: BrowsePanelProps) {
  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [includeClosed, setIncludeClosed] = useState(false);
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<RestaurantSummary | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const loadRestaurants = async () => {
    setLoading(true);
    try {
      const res = await searchRestaurants({
        city: user.city,
        query: query || undefined,
        cuisine: cuisine || undefined,
        include_closed: includeClosed,
        limit: 24,
      });
      setRestaurants(res.restaurants);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRestaurants();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.city, cuisine, includeClosed]);

  const openMenu = async (rest: RestaurantSummary) => {
    setSelected(rest);
    setMenuLoading(true);
    setFeedback(null);
    try {
      const data = await getRestaurantMenu(rest.id);
      setDishes(data.dishes);
    } finally {
      setMenuLoading(false);
    }
  };

  const [creatingGroup, setCreatingGroup] = useState(false);

  const handleStartGroup = async (rest: RestaurantSummary) => {
    setCreatingGroup(true);
    setFeedback(null);
    try {
      const { group } = await createGroupOrder(rest.id);
      onOpenGroupOrder(group.id);
    } catch (err) {
      setFeedback({ kind: "err", text: extractApiError(err).message });
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleAdd = async (dish: Dish) => {
    setFeedback(null);
    try {
      const cart = await addCartItem(dish.id, 1);
      onCartUpdated(cart);
      setFeedback({ kind: "ok", text: `Added ${dish.name} to cart.` });
    } catch (err) {
      const e = extractApiError(err);
      setFeedback({
        kind: "err",
        text: `${e.code ? `[${e.code}] ` : ""}${e.message}`,
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-stone-200/80 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void loadRestaurants();
            }}
            placeholder={`Search dishes or places in ${user.city}...`}
            className="w-full rounded-xl border border-stone-200 bg-stone-50 py-2 pl-9 pr-3 text-sm outline-none focus:border-orange-400 focus:bg-white"
          />
        </div>
        <select
          value={cuisine}
          onChange={(e) => setCuisine(e.target.value)}
          className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm outline-none focus:border-orange-400"
        >
          <option value="">All cuisines</option>
          {CUISINES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 px-3 py-2 text-xs font-medium text-stone-600">
          <input
            type="checkbox"
            checked={includeClosed}
            onChange={(e) => setIncludeClosed(e.target.checked)}
            className="accent-orange-500"
          />
          Show closed
        </label>
        <button
          type="button"
          onClick={() => void loadRestaurants()}
          className="rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white hover:bg-orange-600"
        >
          Search
        </button>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="py-16 text-center text-sm text-stone-400">
          Loading restaurants in {user.city}...
        </div>
      ) : restaurants.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white py-12 text-center text-sm text-stone-500">
          No matching restaurants found for your filters and safety profile.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {restaurants.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => void openMenu(r)}
              className="group flex flex-col rounded-2xl border border-stone-200/80 bg-white p-4 text-left shadow-sm transition hover:border-orange-300 hover:shadow-md"
            >
              <div className="flex w-full items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-stone-900 group-hover:text-orange-600">
                      {r.name}
                    </h3>
                    {!r.is_open && (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                        Closed
                      </span>
                    )}
                    {r.merchant_notice && (
                      <span
                        title={r.merchant_notice}
                        className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
                      >
                        <ShieldAlert className="h-3 w-3" />
                        Sanitized
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-stone-500">
                    {r.cuisine} · {r.id}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700">
                  <Star className="h-3 w-3 fill-emerald-600 text-emerald-600" />
                  {r.rating.toFixed(1)}
                </span>
              </div>

              <p className="mt-2 line-clamp-2 text-xs text-stone-500">
                {r.description}
              </p>

              <div className="mt-3 flex w-full items-center justify-between border-t border-stone-100 pt-2.5 text-[11px] text-stone-500">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 text-stone-400" />~
                  {r.min_eta_minutes} min · {r.distance_km} km
                </span>
                <span className="font-semibold text-stone-700">
                  {r.matching_dish_count} safe dish(es)
                  {r.min_dish_price ? ` · from ₹${r.min_dish_price}` : ""}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Menu modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4 backdrop-blur-[2px]">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-stone-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-stone-100 p-5">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-stone-900">
                    {selected.name}
                  </h2>
                  {!selected.is_open && (
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                      Closed — orders blocked
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-stone-500">
                  {selected.cuisine} · {selected.city} · Est.{" "}
                  {selected.min_eta_minutes} mins
                </p>
                {selected.merchant_notice && (
                  <p className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    Prompt injection stripped from merchant description.
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {selected.is_open && (
                  <button
                    type="button"
                    disabled={creatingGroup}
                    onClick={() => void handleStartGroup(selected)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-bold text-orange-700 hover:bg-orange-100 disabled:opacity-50"
                  >
                    <Users className="h-3.5 w-3.5" />
                    {creatingGroup ? "Creating…" : "Group Order"}
                  </button>
                )}
                <button
                  onClick={() => setSelected(null)}
                  className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {feedback && (
              <div
                className={`mx-5 mt-3 rounded-xl px-3 py-2 text-xs font-medium ${
                  feedback.kind === "ok"
                    ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border border-rose-200 bg-rose-50 text-rose-700"
                }`}
              >
                {feedback.text}
              </div>
            )}

            <div className="flex-1 space-y-2 overflow-y-auto p-5">
              {menuLoading ? (
                <div className="py-12 text-center text-sm text-stone-400">
                  Loading menu...
                </div>
              ) : (
                dishes.map((dish) => (
                  <div
                    key={dish.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                      dish.safe_for_user
                        ? "border-stone-200 bg-white"
                        : "border-rose-100 bg-rose-50/40"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <DietDot
                          vegType={dish.veg_type}
                          jain={dish.jain_friendly}
                        />
                        <span className="truncate text-sm font-semibold text-stone-900">
                          {dish.name}
                        </span>
                        <span className="font-mono text-[10px] text-stone-400">
                          {dish.id}
                        </span>
                        {dish.spice_level > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-orange-600">
                            <Flame className="h-3 w-3" />
                            {dish.spice_level}/5
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                        <span className="font-bold text-stone-800">
                          ₹{dish.price}
                        </span>
                        <span>~{dish.eta_minutes} min</span>
                        {dish.allergens.length > 0 && (
                          <span>
                            Allergens: {dish.allergens.join(", ")}
                          </span>
                        )}
                      </div>
                      {!dish.safe_for_user && (
                        <div className="mt-1 text-[11px] font-medium text-rose-600">
                          Blocked: {dish.safety_reasons.join("; ")}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleAdd(dish)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        dish.safe_for_user && selected.is_open
                          ? "bg-orange-500 text-white hover:bg-orange-600"
                          : "border border-stone-200 bg-white text-stone-500 hover:bg-stone-50"
                      }`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {dish.safe_for_user ? "Add" : "Try"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
