-- Group Orders via shared link (bonus feature).
-- Host owns checkout & delivery address; friends join with scoped guest tokens and
-- their own diet/allergen safety profiles. Keeps single-user /api/orders & /mcp untouched.

CREATE TABLE IF NOT EXISTS group_orders (
  id TEXT PRIMARY KEY,
  host_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'LOCKED', 'ORDERED', 'CANCELLED')) DEFAULT 'OPEN',
  order_id TEXT REFERENCES orders(id),
  confirmation_id TEXT REFERENCES order_confirmations(id),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_group_orders_host ON group_orders(host_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS group_participants (
  id UUID PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL,
  diet TEXT NOT NULL CHECK (diet IN ('jain', 'veg', 'eggetarian', 'nonveg')),
  allergens TEXT[] NOT NULL DEFAULT '{}',
  join_token_hash TEXT UNIQUE,
  is_host BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_group_participants_group ON group_participants(group_id);

CREATE TABLE IF NOT EXISTS group_order_items (
  id UUID PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES group_participants(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, participant_id, dish_id)
);

CREATE INDEX IF NOT EXISTS idx_group_order_items_group ON group_order_items(group_id);
