import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Flame,
  Lock,
  Minus,
  Plus,
  Trash2,
  Unlock,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { COMMON_ALLERGENS, type Diet } from "../types";
import {
  API_BASE_URL,
  addGroupItem,
  cancelGroupOrder,
  extractApiError,
  fetchGroupMenu,
  fetchGroupOrder,
  getStoredGroupToken,
  getStoredToken,
  joinGroupOrder,
  placeGroupOrder,
  previewGroupCheckout,
  removeGroupItem,
  setGroupLock,
  setStoredGroupToken,
  updateGroupItem,
  type GroupCheckoutPreview,
  type GroupMenuDish,
  type GroupOrderView,
} from "../lib/api";
import { streamSse } from "../lib/sse";
import { DietDot } from "./CartPanel";

interface GroupOrderPageProps {
  groupId: string;
  onBackHome: () => void;
}

export function GroupOrderPage({ groupId, onBackHome }: GroupOrderPageProps) {
  const [group, setGroup] = useState<GroupOrderView | null>(null);
  const [dishes, setDishes] = useState<GroupMenuDish[]>([]);
  const [loading, setLoading] = useState(true);
  const [guestToken, setGuestToken] = useState<string | null>(() =>
    getStoredGroupToken(groupId)
  );
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Join form for guests
  const [joinName, setJoinName] = useState("");
  const [joinDiet, setJoinDiet] = useState<Diet>("veg");
  const [joinAllergens, setJoinAllergens] = useState<string[]>([]);
  const [joining, setJoining] = useState(false);

  // Host checkout & expiry countdown
  const [preview, setPreview] = useState<GroupCheckoutPreview | null>(null);
  const [confirmHighValue, setConfirmHighValue] = useState(false);
  const [confirmCancelGroup, setConfirmCancelGroup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const loadAll = useCallback(
    async (tok: string | null) => {
      try {
        const [g, m] = await Promise.all([
          fetchGroupOrder(groupId, tok),
          fetchGroupMenu(groupId, tok),
        ]);
        setGroup(g);
        setDishes(m.dishes);
        setError(null);
      } catch (err) {
        setError(extractApiError(err).message);
      } finally {
        setLoading(false);
      }
    },
    [groupId]
  );

  useEffect(() => {
    void loadAll(guestToken);
  }, [guestToken, loadAll]);

  // Live SSE sync across Host + all friends' browser tabs
  useEffect(() => {
    const controller = new AbortController();
    const authToken = getStoredToken();
    void streamSse(`${API_BASE_URL}/api/groups/${groupId}/stream`, {
      token: authToken,
      headers: guestToken ? { "X-Group-Token": guestToken } : undefined,
      signal: controller.signal,
      onEvent: ({ event, data }) => {
        if ((event === "group" || event === "done") && data) {
          setGroup(data as GroupOrderView);
        }
      },
    }).catch(() => {
      // Ignore abort errors on unmount
    });
    return () => controller.abort();
  }, [groupId, guestToken]);

  const handleCopyLink = async () => {
    const url = `${window.location.origin}/group/${groupId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback silently
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinName.trim()) return;
    setJoining(true);
    setFeedback(null);
    try {
      const res = await joinGroupOrder(groupId, {
        display_name: joinName.trim(),
        diet: joinDiet,
        allergens: joinAllergens,
      });
      setStoredGroupToken(groupId, res.guest_token);
      setGuestToken(res.guest_token);
      setGroup(res.group);
      const m = await fetchGroupMenu(groupId, res.guest_token);
      setDishes(m.dishes);
      setFeedback({
        kind: "ok",
        text: `Joined as ${joinName.trim()}! Your diet & allergen filters are now active.`,
      });
    } catch (err) {
      setFeedback({ kind: "err", text: extractApiError(err).message });
    } finally {
      setJoining(false);
    }
  };

  const handleAdd = async (dish: GroupMenuDish) => {
    setFeedback(null);
    try {
      const updated = await addGroupItem(groupId, dish.id, 1, guestToken);
      setGroup(updated);
      setPreview(null);
      setFeedback({ kind: "ok", text: `Added ${dish.name}.` });
    } catch (err) {
      const e = extractApiError(err);
      setFeedback({
        kind: "err",
        text: `${e.code ? `[${e.code}] ` : ""}${e.message}`,
      });
    }
  };

  const handleSetQuantity = async (itemId: string, nextQty: number) => {
    setFeedback(null);
    try {
      const updated = await updateGroupItem(groupId, itemId, nextQty, guestToken);
      setGroup(updated);
      setPreview(null);
    } catch (err) {
      setFeedback({ kind: "err", text: extractApiError(err).message });
    }
  };

  const handleRemove = async (itemId: string) => {
    setFeedback(null);
    try {
      const updated = await removeGroupItem(groupId, itemId, guestToken);
      setGroup(updated);
      setPreview(null);
    } catch (err) {
      setFeedback({ kind: "err", text: extractApiError(err).message });
    }
  };

  const handleToggleLock = async () => {
    if (!group) return;
    setBusy(true);
    setFeedback(null);
    setPreview(null);
    try {
      const updated = await setGroupLock(groupId, group.status === "OPEN");
      setGroup(updated);
    } catch (err) {
      setFeedback({ kind: "err", text: extractApiError(err).message });
    } finally {
      setBusy(false);
    }
  };

  // Cancelling preview UNLOCKS the group again so everyone can keep editing!
  const handleCancelPreview = async () => {
    setBusy(true);
    setPreview(null);
    setConfirmHighValue(false);
    try {
      const updated = await setGroupLock(groupId, false);
      setGroup(updated);
      setFeedback({
        kind: "ok",
        text: "Checkout preview cancelled — group is unlocked so everyone can add items again.",
      });
    } catch (err) {
      setFeedback({ kind: "err", text: extractApiError(err).message });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelGroup = async () => {
    setBusy(true);
    setFeedback(null);
    setPreview(null);
    try {
      const updated = await cancelGroupOrder(groupId);
      setGroup(updated);
      setConfirmCancelGroup(false);
      setFeedback({
        kind: "ok",
        text: "Group order cancelled. This share link is now closed.",
      });
    } catch (err) {
      setFeedback({ kind: "err", text: extractApiError(err).message });
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewCheckout = async () => {
    setBusy(true);
    setFeedback(null);
    setConfirmHighValue(false);
    try {
      const p = await previewGroupCheckout(groupId);
      setPreview(p);
    } catch (err) {
      setFeedback({ kind: "err", text: extractApiError(err).message });
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (!preview) return;
    setBusy(true);
    setFeedback(null);
    try {
      const ord = await placeGroupOrder(
        groupId,
        preview.confirmation_id,
        preview.requires_high_value_confirm ? confirmHighValue : false
      );
      setPreview(null);
      setFeedback({
        kind: "ok",
        text: `Group order placed! Order ID: ${ord.order_id} (₹${ord.total})`,
      });
      await loadAll(guestToken);
    } catch (err) {
      setFeedback({ kind: "err", text: extractApiError(err).message });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FFFBF7] text-sm text-stone-500">
        Loading group order…
      </div>
    );
  }

  if (error || !group) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#FFFBF7] px-4 text-center">
        <p className="text-sm font-semibold text-rose-600">
          {error ?? "Group order not found."}
        </p>
        <button
          onClick={onBackHome}
          className="rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white"
        >
          Back to Twiggy Genie
        </button>
      </div>
    );
  }

  const me = group.me;
  const isHost = Boolean(me?.is_host);
  const msLeft = new Date(group.expires_at).getTime() - nowMs;
  const isExpired =
    Boolean(group.is_expired) ||
    ((group.status === "OPEN" || group.status === "LOCKED") && msLeft <= 0);
  const expiryLabel = isExpired
    ? "Expired"
    : msLeft >= 60 * 60 * 1000
      ? `Expires in ${Math.floor(msLeft / (60 * 60 * 1000))}h ${Math.floor(
          (msLeft % (60 * 60 * 1000)) / 60_000
        )}m`
      : `Expires in ${Math.max(1, Math.ceil(msLeft / 60_000))}m`;
  const canEdit = group.status === "OPEN" && !isExpired && Boolean(me);

  return (
    <div className="min-h-screen bg-[#FFFBF7]">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              onClick={onBackHome}
              className="rounded-lg border border-stone-200 p-1.5 text-stone-600 hover:bg-stone-50"
              title="Back to Twiggy Genie"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500 text-white">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-extrabold text-stone-900">
                  {group.title}
                </h1>
                <GroupStatusBadge
                  status={isExpired ? "CANCELLED" : group.status}
                  label={isExpired ? "EXPIRED" : group.status}
                />
              </div>
              <div className="flex items-center gap-2 text-[11px] text-stone-500">
                <UtensilsCrossed className="h-3 w-3 text-orange-500" />
                {group.restaurant.name} · {group.restaurant.city} · Hosted by{" "}
                {group.host_name}
                <span className="inline-flex items-center gap-0.5">
                  <Clock className="h-3 w-3" />~{group.restaurant.eta_minutes}m
                </span>
                {(group.status === "OPEN" || group.status === "LOCKED") && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                      isExpired
                        ? "bg-rose-100 text-rose-700"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {expiryLabel}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isHost &&
              (group.status === "OPEN" || group.status === "LOCKED") &&
              !isExpired &&
              (!confirmCancelGroup ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmCancelGroup(true)}
                  className="rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                >
                  Cancel group
                </button>
              ) : (
                <div className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px]">
                  <span className="font-semibold text-rose-800">Cancel link?</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCancelGroup()}
                    className="rounded-lg bg-rose-600 px-2 py-0.5 font-bold text-white"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCancelGroup(false)}
                    className="rounded-lg px-1.5 py-0.5 font-medium text-stone-600"
                  >
                    No
                  </button>
                </div>
              ))}
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-bold text-orange-700 hover:bg-orange-100"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" /> Link copied!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" /> Copy share link
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-4 px-4 py-5 lg:grid-cols-12">
        {/* Left: Join form OR menu */}
        <div className="space-y-4 lg:col-span-7">
          {feedback && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                feedback.kind === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-700"
              }`}
            >
              {feedback.text}
            </div>
          )}

          {group.status === "ORDERED" && (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">
              <CheckCircle2 className="h-5 w-5" />
              Order placed! Order ID:{" "}
              <code className="font-mono">{group.order_id}</code> — Host can
              track it live in Orders.
            </div>
          )}

          {(group.status === "CANCELLED" || isExpired) && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">
              {group.status === "CANCELLED"
                ? "This group order was cancelled by the host. The share link is no longer active."
                : "This group order link has expired and can no longer accept items."}
            </div>
          )}

          {!me && group.status === "OPEN" && !isExpired && (
            <form
              onSubmit={handleJoin}
              className="space-y-4 rounded-2xl border border-orange-200 bg-white p-5 shadow-sm"
            >
              <div>
                <h2 className="text-base font-bold text-stone-900">
                  Join {group.host_name}'s group order
                </h2>
                <p className="text-xs text-stone-500">
                  No account needed — enter your name and safety preferences so
                  we block unsafe dishes for you automatically.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-stone-600">
                    Your name
                  </span>
                  <input
                    required
                    value={joinName}
                    onChange={(e) => setJoinName(e.target.value)}
                    placeholder="Rahul"
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-orange-400"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-stone-600">
                    Diet
                  </span>
                  <select
                    value={joinDiet}
                    onChange={(e) => setJoinDiet(e.target.value as Diet)}
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm outline-none focus:border-orange-400"
                  >
                    <option value="jain">Jain</option>
                    <option value="veg">Veg</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </label>
              </div>
              <div>
                <span className="mb-1.5 block text-xs font-semibold text-stone-600">
                  Allergens to block for your items
                </span>
                <div className="flex flex-wrap gap-2">
                  {COMMON_ALLERGENS.map((item) => {
                    const active = joinAllergens.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() =>
                          setJoinAllergens((prev) =>
                            prev.includes(item)
                              ? prev.filter((a) => a !== item)
                              : [...prev, item]
                          )
                        }
                        className={`rounded-full border px-3 py-1 text-xs font-medium ${
                          active
                            ? "border-rose-300 bg-rose-50 text-rose-700"
                            : "border-stone-200 text-stone-600"
                        }`}
                      >
                        {item.replace("_", " ")}
                      </button>
                    );
                  })}
                </div>
              </div>
              <button
                type="submit"
                disabled={joining}
                className="w-full rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-white hover:bg-orange-600 disabled:opacity-60"
              >
                {joining ? "Joining…" : "Join & pick dishes"}
              </button>
            </form>
          )}

          {/* Menu */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-stone-900">
                {group.restaurant.name} Menu ({dishes.length})
              </h2>
              {me && (
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  Filtered for {me.display_name} ({me.diet}
                  {me.allergens.length ? `, no ${me.allergens.join(", ")}` : ""})
                </span>
              )}
            </div>
            <div className="space-y-2">
              {dishes.map((dish) => (
                <div
                  key={dish.id}
                  className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                    dish.safe_for_me
                      ? "border-stone-200 bg-white"
                      : "border-rose-100 bg-rose-50/40"
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <DietDot vegType={dish.veg_type} jain={dish.jain_friendly} />
                      <span className="text-sm font-semibold text-stone-900">
                        {dish.name}
                      </span>
                      {dish.spice_level > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-orange-600">
                          <Flame className="h-3 w-3" />
                          {dish.spice_level}/5
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                      <span className="font-bold text-stone-800">
                        ₹{dish.price}
                      </span>
                      {dish.allergens.length > 0 && (
                        <span>Allergens: {dish.allergens.join(", ")}</span>
                      )}
                    </div>
                    {!dish.safe_for_me && (
                      <div className="mt-1 text-[11px] font-medium text-rose-600">
                        Blocked: {dish.safety_reasons.join("; ")}
                      </div>
                    )}
                  </div>
                  {canEdit && (() => {
                    const myItem = group.items.find(
                      (i) =>
                        i.participant_id === me?.participant_id &&
                        i.dish_id === dish.id
                    );
                    if (myItem) {
                      return (
                        <div className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-orange-300 bg-orange-50">
                          <button
                            type="button"
                            onClick={() =>
                              void handleSetQuantity(
                                myItem.item_id,
                                myItem.quantity - 1
                              )
                            }
                            className="p-1.5 text-orange-700 hover:bg-orange-100 rounded-l-lg"
                            title="Decrease quantity"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="min-w-[22px] text-center text-xs font-bold text-orange-900">
                            {myItem.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleSetQuantity(
                                myItem.item_id,
                                myItem.quantity + 1
                              )
                            }
                            className="p-1.5 text-orange-700 hover:bg-orange-100 rounded-r-lg"
                            title="Increase quantity"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    }
                    return (
                      <button
                        type="button"
                        onClick={() => void handleAdd(dish)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold ${
                          dish.safe_for_me
                            ? "bg-orange-500 text-white hover:bg-orange-600"
                            : "border border-stone-200 bg-white text-stone-500"
                        }`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {dish.safe_for_me ? "Add" : "Try"}
                      </button>
                    );
                  })()}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Live Split Bill by Person */}
        <div className="lg:col-span-5">
          <div className="sticky top-20 space-y-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <h2 className="text-sm font-bold text-stone-900">
                Live Group Cart ({group.participants.length} people ·{" "}
                {group.item_count} items)
              </h2>
              {isHost &&
                (group.status === "OPEN" || group.status === "LOCKED") && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleLock()}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-50"
                  >
                    {group.status === "OPEN" ? (
                      <>
                        <Lock className="h-3 w-3" /> Lock
                      </>
                    ) : (
                      <>
                        <Unlock className="h-3 w-3" /> Unlock
                      </>
                    )}
                  </button>
                )}
            </div>

            <div className="space-y-3">
              {group.participants.map((p) => {
                const pItems = group.items.filter(
                  (i) => i.participant_id === p.participant_id
                );
                return (
                  <div
                    key={p.participant_id}
                    className="rounded-xl border border-stone-100 bg-stone-50/70 p-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-bold text-stone-900">
                        {p.display_name}
                        {p.is_host && (
                          <span className="ml-1.5 rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold text-orange-700">
                            Host
                          </span>
                        )}
                        <span className="ml-1.5 text-[10px] font-normal text-stone-500">
                          {p.diet}
                          {p.allergens.length
                            ? ` · no ${p.allergens.join(", ")}`
                            : ""}
                        </span>
                      </div>
                      <span className="text-xs font-bold text-stone-800">
                        ₹{p.estimated_total_share}
                        <span className="text-[10px] font-normal text-stone-400">
                          {" "}
                          split
                        </span>
                      </span>
                    </div>
                    {pItems.length === 0 ? (
                      <div className="mt-1 text-[11px] text-stone-400">
                        Picking dishes…
                      </div>
                    ) : (
                      <div className="mt-2 space-y-1.5">
                        {pItems.map((item) => {
                          const canDel =
                            group.status === "OPEN" &&
                            (isHost ||
                              item.participant_id === me?.participant_id);
                          return (
                            <div
                              key={item.item_id}
                              className="flex items-start justify-between gap-2 text-xs"
                            >
                              <div>
                                <span>
                                  {item.quantity}× {item.dish_name}
                                </span>
                                {item.host_safety_warning && isHost && (
                                  <div className="mt-0.5 flex items-center gap-1 text-[10px] font-medium text-amber-700">
                                    <AlertTriangle className="h-3 w-3" />
                                    Friend item — {item.host_safety_warning}
                                  </div>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {canDel && (
                                  <div className="inline-flex items-center rounded-lg border border-stone-200 bg-white">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleSetQuantity(
                                          item.item_id,
                                          item.quantity - 1
                                        )
                                      }
                                      className="p-1 text-stone-600 hover:text-orange-600"
                                      title="Decrease quantity"
                                    >
                                      <Minus className="h-3 w-3" />
                                    </button>
                                    <span className="min-w-[18px] text-center text-[11px] font-bold text-stone-900">
                                      {item.quantity}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleSetQuantity(
                                          item.item_id,
                                          item.quantity + 1
                                        )
                                      }
                                      className="p-1 text-stone-600 hover:text-orange-600"
                                      title="Increase quantity"
                                    >
                                      <Plus className="h-3 w-3" />
                                    </button>
                                  </div>
                                )}
                                <span className="min-w-[42px] text-right font-medium">
                                  ₹{item.line_total}
                                </span>
                                {canDel && (
                                  <button
                                    type="button"
                                    onClick={() => void handleRemove(item.item_id)}
                                    className="text-stone-400 hover:text-rose-500"
                                    title="Remove entire item"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="space-y-1 border-t border-dashed border-stone-200 pt-3 text-xs">
              <div className="flex justify-between text-stone-600">
                <span>Subtotal</span>
                <span>₹{group.subtotal}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Delivery (1 shared fee)</span>
                <span>
                  {group.delivery_fee === 0 ? "FREE" : `₹${group.delivery_fee}`}
                </span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>GST (5%)</span>
                <span>₹{group.taxes}</span>
              </div>
              <div className="flex justify-between pt-1 text-sm font-bold text-stone-900">
                <span>Group Total</span>
                <span>₹{group.total}</span>
              </div>
            </div>

            {isHost &&
              group.status !== "ORDERED" &&
              group.items.length > 0 &&
              (!preview ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePreviewCheckout()}
                  className="w-full rounded-xl bg-stone-900 py-2.5 text-xs font-bold text-white hover:bg-stone-800 disabled:opacity-60"
                >
                  {busy ? "Locking & previewing…" : "Lock & Preview Group Checkout"}
                </button>
              ) : (
                <div className="space-y-2.5 rounded-xl border border-orange-200 bg-orange-50/70 p-3 text-[11px]">
                  <div className="font-bold text-orange-800">
                    Ready to place to {preview.delivery_address}
                  </div>
                  <code className="block font-mono text-[10px] text-stone-600">
                    {preview.confirmation_id}
                  </code>
                  {preview.group_warnings.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
                      {preview.group_warnings.map((w) => (
                        <div key={w}>• {w}</div>
                      ))}
                    </div>
                  )}
                  {preview.requires_high_value_confirm && (
                    <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-amber-900">
                      <input
                        type="checkbox"
                        checked={confirmHighValue}
                        onChange={(e) => setConfirmHighValue(e.target.checked)}
                        className="mt-0.5 accent-orange-600"
                      />
                      <span>
                        Confirm high-value group order of{" "}
                        <strong>₹{preview.total}</strong> (above ₹
                        {preview.high_value_threshold_inr}).
                      </span>
                    </label>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCancelPreview()}
                      className="flex-1 rounded-lg border border-stone-200 bg-white py-2 text-xs font-semibold text-stone-600 hover:bg-stone-50 disabled:opacity-50"
                    >
                      Cancel &amp; unlock
                    </button>
                    <button
                      type="button"
                      disabled={
                        busy ||
                        (preview.requires_high_value_confirm && !confirmHighValue)
                      }
                      onClick={() => void handlePlaceOrder()}
                      className="flex-1 rounded-lg bg-orange-500 py-2 text-xs font-bold text-white hover:bg-orange-600 disabled:opacity-45"
                    >
                      Place ₹{preview.total}
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>
      </main>
    </div>
  );
}

function GroupStatusBadge({
  status,
  label,
}: {
  status: "OPEN" | "LOCKED" | "ORDERED" | "CANCELLED";
  label: string;
}) {
  const styles: Record<typeof status, string> = {
    OPEN: "bg-emerald-50 text-emerald-700",
    LOCKED: "bg-amber-100 text-amber-800",
    ORDERED: "bg-blue-50 text-blue-700",
    CANCELLED: "bg-rose-50 text-rose-700",
  };
  const dotStyles: Record<typeof status, string> = {
    OPEN: "bg-emerald-500 animate-pulse",
    LOCKED: "bg-amber-500",
    ORDERED: "bg-blue-500",
    CANCELLED: "bg-rose-500",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${styles[status]}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dotStyles[status]}`} />
      {label}
    </span>
  );
}
