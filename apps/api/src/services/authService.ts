import crypto from "node:crypto";
import { config } from "../config.js";
import { query } from "../db/pool.js";
import type { Diet } from "../domain/constants.js";
import {
  normalizeAllergens,
  normalizeDiet,
  resolveCityLocation,
} from "../domain/normalize.js";
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  is_eval: boolean;
  created_at: string;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  is_eval: boolean;
  created_at: Date;
}

function toPublicUser(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: row.allergens ?? [],
    default_budget: row.default_budget,
    is_eval: row.is_eval,
    created_at: row.created_at.toISOString(),
  };
}

async function issueToken(
  userId: string,
  label: string,
  ttlMs: number
): Promise<string> {
  const rawToken = generateOpaqueToken(label === "eval" ? "twg_eval" : "twg");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs);

  await query(
    `INSERT INTO auth_tokens (token_hash, user_id, label, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [tokenHash, userId, label, expiresAt]
  );

  return rawToken;
}

export interface SignupInput {
  email: string;
  password: string;
  name: string;
  city: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet: string;
  allergens?: string[];
  default_budget?: number;
}

export async function signupUser(
  input: SignupInput
): Promise<{ token: string; user: UserProfile }> {
  const email = input.email.trim().toLowerCase();
  const existing = await query<{ id: string }>(
    "SELECT id FROM users WHERE email = $1",
    [email]
  );
  if (existing.rowCount && existing.rowCount > 0) {
    throw new AppError(
      409,
      "CONFLICT",
      "An account with this email already exists."
    );
  }

  let diet: Diet;
  let loc;
  try {
    diet = normalizeDiet(input.diet);
    loc = resolveCityLocation(input.city);
  } catch (err) {
    throw new AppError(400, "VALIDATION_ERROR", (err as Error).message);
  }

  const userId = crypto.randomUUID();
  const passwordHash = hashPassword(input.password);
  const allergens = normalizeAllergens(input.allergens);
  const address = input.address?.trim() || loc.defaultAddress;
  const lat = input.lat ?? loc.lat;
  const lng = input.lng ?? loc.lng;
  const defaultBudget = input.default_budget ?? 500;

  const inserted = await query<UserRow>(
    `INSERT INTO users (
       id, email, password_hash, name, city, address, lat, lng, diet, allergens, default_budget, is_eval
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,FALSE)
     RETURNING *`,
    [
      userId,
      email,
      passwordHash,
      input.name.trim(),
      loc.city,
      address,
      lat,
      lng,
      diet,
      allergens,
      defaultBudget,
    ]
  );

  const token = await issueToken(
    userId,
    "session",
    config.loginTokenTtlDays * 24 * 60 * 60 * 1000
  );
  return { token, user: toPublicUser(inserted.rows[0]) };
}

export async function loginUser(
  emailRaw: string,
  password: string
): Promise<{ token: string; user: UserProfile }> {
  const email = emailRaw.trim().toLowerCase();
  const result = await query<UserRow>(
    "SELECT * FROM users WHERE email = $1",
    [email]
  );
  const row = result.rows[0];
  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new AppError(401, "UNAUTHORIZED", "Invalid email or password.");
  }

  const token = await issueToken(
    row.id,
    "session",
    config.loginTokenTtlDays * 24 * 60 * 60 * 1000
  );
  return { token, user: toPublicUser(row) };
}

export async function logoutToken(rawToken: string): Promise<void> {
  const tokenHash = hashToken(rawToken);
  await query("DELETE FROM auth_tokens WHERE token_hash = $1", [tokenHash]);
}

export interface EvalTokenInput {
  diet: string;
  allergens?: string[];
  city: string;
  budget?: number;
  address?: string;
  lat?: number;
  lng?: number;
}

/**
 * Required evaluator contract: POST /api/eval/token
 * Always creates a brand-new isolated user and returns an opaque bearer token
 * usable on both /api/* and /mcp.
 */
export async function createEvalUserAndToken(
  input: EvalTokenInput
): Promise<{ token: string; user: UserProfile }> {
  let diet: Diet;
  let loc;
  try {
    diet = normalizeDiet(input.diet);
    loc = resolveCityLocation(input.city);
  } catch (err) {
    throw new AppError(400, "VALIDATION_ERROR", (err as Error).message);
  }

  const userId = crypto.randomUUID();
  const email = `eval_${userId}@twiggy.local`;
  const passwordHash = hashPassword(crypto.randomBytes(24).toString("hex"));
  const allergens = normalizeAllergens(input.allergens);
  const address = input.address?.trim() || loc.defaultAddress;
  const lat = input.lat ?? loc.lat;
  const lng = input.lng ?? loc.lng;
  const defaultBudget = input.budget ?? 500;

  const inserted = await query<UserRow>(
    `INSERT INTO users (
       id, email, password_hash, name, city, address, lat, lng, diet, allergens, default_budget, is_eval
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE)
     RETURNING *`,
    [
      userId,
      email,
      passwordHash,
      `Eval User (${loc.city})`,
      loc.city,
      address,
      lat,
      lng,
      diet,
      allergens,
      defaultBudget,
    ]
  );

  const token = await issueToken(
    userId,
    "eval",
    config.evalTokenTtlHours * 60 * 60 * 1000
  );
  return { token, user: toPublicUser(inserted.rows[0]) };
}

export async function authenticateToken(
  rawToken: string
): Promise<UserProfile | null> {
  const tokenHash = hashToken(rawToken);
  const result = await query<UserRow>(
    `SELECT u.*
     FROM auth_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1 AND t.expires_at > NOW()`,
    [tokenHash]
  );
  const row = result.rows[0];
  return row ? toPublicUser(row) : null;
}

export interface UpdateProfileInput {
  name?: string;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet?: string;
  allergens?: string[];
  default_budget?: number;
}

export async function updateUserProfile(
  userId: string,
  input: UpdateProfileInput
): Promise<UserProfile> {
  const existing = await query<UserRow>("SELECT * FROM users WHERE id = $1", [
    userId,
  ]);
  const current = existing.rows[0];
  if (!current) {
    throw new AppError(404, "NOT_FOUND", "User not found.");
  }

  let city = current.city;
  let lat = current.lat;
  let lng = current.lng;
  let address = current.address;
  let diet = current.diet;

  try {
    if (input.city !== undefined) {
      const loc = resolveCityLocation(input.city);
      city = loc.city;
      if (input.lat === undefined) lat = loc.lat;
      if (input.lng === undefined) lng = loc.lng;
      if (input.address === undefined && current.city !== loc.city) {
        address = loc.defaultAddress;
      }
    }
    if (input.diet !== undefined) {
      diet = normalizeDiet(input.diet);
    }
  } catch (err) {
    throw new AppError(400, "VALIDATION_ERROR", (err as Error).message);
  }

  if (input.lat !== undefined) lat = input.lat;
  if (input.lng !== undefined) lng = input.lng;
  if (input.address !== undefined) address = input.address.trim();

  const allergens =
    input.allergens !== undefined
      ? normalizeAllergens(input.allergens)
      : current.allergens;
  const name = input.name?.trim() || current.name;
  const defaultBudget = input.default_budget ?? current.default_budget;

  const updated = await query<UserRow>(
    `UPDATE users
     SET name = $2,
         city = $3,
         address = $4,
         lat = $5,
         lng = $6,
         diet = $7,
         allergens = $8,
         default_budget = $9,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [userId, name, city, address, lat, lng, diet, allergens, defaultBudget]
  );

  // Invalidate any open preview confirmation when delivery address or safety profile changes.
  const safetyOrAddressChanged =
    address !== current.address ||
    diet !== current.diet ||
    JSON.stringify(allergens) !== JSON.stringify([...current.allergens].sort());
  if (safetyOrAddressChanged) {
    await query(
      `UPDATE order_confirmations
       SET invalidated_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL AND invalidated_at IS NULL`,
      [userId]
    );
  }

  return toPublicUser(updated.rows[0]);
}
