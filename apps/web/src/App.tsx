import { useCallback, useEffect, useState } from "react";
import {
  LogOut,
  MapPin,
  MessageSquare,
  Package,
  ShieldCheck,
  Store,
  UserCog,
  UtensilsCrossed,
} from "lucide-react";
import type { CartView, OrderView, UserProfile } from "./types";
import {
  fetchCart,
  fetchOrders,
  getMe,
  getStoredToken,
  logout,
  pingAgentHealth,
  pingApiHealth,
  setStoredToken,
  setUnauthorizedHandler,
} from "./lib/api";
import { AuthView } from "./components/AuthView";
import { BrowsePanel } from "./components/BrowsePanel";
import { CartPanel } from "./components/CartPanel";
import { ChatPanel } from "./components/ChatPanel";
import { GroupOrderPage } from "./components/GroupOrderPage";
import { OrdersPanel } from "./components/OrdersPanel";
import { ProfileModal } from "./components/ProfileModal";

function getGroupIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/group\/([a-zA-Z0-9_-]+)\/?$/);
  return match?.[1] ?? null;
}

type Tab = "chat" | "browse" | "orders";

export function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [groupId, setGroupId] = useState<string | null>(() =>
    getGroupIdFromPath(window.location.pathname)
  );
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<Tab>("chat");
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [agentStatus, setAgentStatus] = useState<
    "checking" | "ready" | "no_key" | "offline"
  >("checking");

  const handleLogout = useCallback(async () => {
    await logout();
    setStoredToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setActiveOrderId(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setStoredToken(null);
      setUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Warm up free-tier services on mount & restore existing session
  useEffect(() => {
    void pingApiHealth();
    void pingAgentHealth().then((res) => {
      if (!res.ok) setAgentStatus("offline");
      else if (!res.api_key_configured) setAgentStatus("no_key");
      else setAgentStatus("ready");
    });

    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }

    void getMe()
      .then(async (profile) => {
        setUser(profile);
        const [c, o] = await Promise.all([fetchCart(), fetchOrders()]);
        setCart(c);
        setOrders(o);
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setBooting(false));
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      const c = await fetchCart();
      setCart(c);
    } catch {
      // ignore transient error
    }
  }, []);

  const refreshOrders = useCallback(async () => {
    try {
      const o = await fetchOrders();
      setOrders(o);
    } catch {
      // ignore
    }
  }, []);

  const handleAuthenticated = async (token: string, profile: UserProfile) => {
    setStoredToken(token);
    setUser(profile);
    const [c, o] = await Promise.all([fetchCart(), fetchOrders()]);
    setCart(c);
    setOrders(o);
  };

  const handleCartUpdated = useCallback(
    (nextCart: CartView | null) => {
      if (nextCart) setCart(nextCart);
      else void refreshCart();
    },
    [refreshCart]
  );

  const handleOrderPlaced = useCallback(
    (order: OrderView, fromChat = false) => {
      setOrders((prev) => [
        order,
        ...prev.filter((o) => o.order_id !== order.order_id),
      ]);
      setActiveOrderId(order.order_id);
      setCart(null);
      void refreshCart();
      // Keep user in chat when ordered via Genie so they see the live SSE tracker card right in chat (G3).
      if (!fromChat) {
        setTab("orders");
      }
    },
    [refreshCart]
  );

  const liveChatOrder =
    orders.find((o) => o.order_id === activeOrderId) ??
    orders.find((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED") ??
    null;

  const handleOrderUpdated = useCallback((updated: OrderView) => {
    setOrders((prev) =>
      prev.map((o) => (o.order_id === updated.order_id ? updated : o))
    );
  }, []);

  useEffect(() => {
    const onPop = () => setGroupId(getGroupIdFromPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigateToGroup = useCallback((id: string) => {
    window.history.pushState({}, "", `/group/${id}`);
    setGroupId(id);
  }, []);

  const navigateHome = useCallback(() => {
    window.history.pushState({}, "", "/");
    setGroupId(null);
    void refreshOrders();
  }, [refreshOrders]);

  if (groupId) {
    return <GroupOrderPage groupId={groupId} onBackHome={navigateHome} />;
  }

  if (booting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#FFFBF7] text-stone-500">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-500 text-white shadow-lg shadow-orange-500/20">
          <UtensilsCrossed className="h-6 w-6 animate-pulse" />
        </div>
        <p className="mt-3 text-sm font-medium">Loading Twiggy Genie…</p>
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="min-h-screen bg-[#FFFBF7]">
      {/* Sticky top nav */}
      <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-sm">
              <UtensilsCrossed className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-extrabold leading-none text-stone-900">
                Twiggy Genie
              </div>
              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-stone-500">
                <MapPin className="h-3 w-3 text-orange-500" />
                {user.city}
              </div>
            </div>
          </div>

          {/* Center nav tabs */}
          <nav className="flex rounded-xl bg-stone-100 p-1">
            <TabButton
              active={tab === "chat"}
              onClick={() => setTab("chat")}
              icon={<MessageSquare className="h-3.5 w-3.5" />}
              label="Genie Chat"
            />
            <TabButton
              active={tab === "browse"}
              onClick={() => setTab("browse")}
              icon={<Store className="h-3.5 w-3.5" />}
              label="Browse"
            />
            <TabButton
              active={tab === "orders"}
              onClick={() => {
                setTab("orders");
                void refreshOrders();
              }}
              icon={<Package className="h-3.5 w-3.5" />}
              label={`Orders${orders.length ? ` (${orders.length})` : ""}`}
            />
          </nav>

          {/* Right profile pills */}
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 sm:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5" />
              {user.diet}
              {user.allergens.length > 0
                ? ` · no ${user.allergens.join(", ")}`
                : ""}
            </span>
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50"
            >
              <UserCog className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Profile</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-xl border border-stone-200 bg-white p-1.5 text-stone-500 hover:bg-rose-50 hover:text-rose-600"
              title="Log out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main layout — keep ChatPanel mounted across tab switches so live chat & streaming persist */}
      <main className="mx-auto grid max-w-7xl gap-4 px-4 py-4 lg:grid-cols-12">
        <div className={tab === "chat" ? "lg:col-span-8" : "hidden"}>
          <ChatPanel
            key={user.id}
            user={user}
            agentStatus={agentStatus}
            activeOrder={liveChatOrder}
            onCartUpdated={handleCartUpdated}
            onOrderPlaced={handleOrderPlaced}
            onOrderUpdated={handleOrderUpdated}
            onOpenOrdersTab={() => {
              setTab("orders");
              void refreshOrders();
            }}
          />
        </div>

        {tab === "browse" && (
          <div className="lg:col-span-8">
            <BrowsePanel
              user={user}
              onCartUpdated={handleCartUpdated}
              onOpenGroupOrder={navigateToGroup}
            />
          </div>
        )}

        {tab === "orders" && (
          <div className="lg:col-span-12">
            <OrdersPanel
              orders={orders}
              activeOrderId={activeOrderId}
              onOrderUpdated={handleOrderUpdated}
              onRefresh={() => void refreshOrders()}
            />
          </div>
        )}

        {tab !== "orders" && (
          <div className="lg:col-span-4">
            <CartPanel
              cart={cart}
              onCartChange={handleCartUpdated}
              onOrderPlaced={handleOrderPlaced}
            />
          </div>
        )}
      </main>

      {profileOpen && (
        <ProfileModal
          user={user}
          onClose={() => setProfileOpen(false)}
          onUpdated={(updated) => {
            setUser(updated);
            void refreshCart();
          }}
        />
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
        active
          ? "bg-white text-stone-900 shadow-sm"
          : "text-stone-500 hover:text-stone-800"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}
export default App;
