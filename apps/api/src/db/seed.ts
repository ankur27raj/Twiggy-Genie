import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { config } from "../config.js";
import { closePool, withTransaction } from "./pool.js";

const restaurantRowSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishRowSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

const BATCH_SIZE = 200;

export async function seedDatabase(datasetDir = config.datasetDir): Promise<{
  restaurants: number;
  dishes: number;
}> {
  const restaurantsPath = path.join(datasetDir, "restaurants.json");
  const dishesPath = path.join(datasetDir, "dishes.json");

  const restaurantsRaw = JSON.parse(await fs.readFile(restaurantsPath, "utf8"));
  const dishesRaw = JSON.parse(await fs.readFile(dishesPath, "utf8"));

  const restaurants = z.array(restaurantRowSchema).parse(restaurantsRaw);
  const dishes = z.array(dishRowSchema).parse(dishesRaw);

  await withTransaction(async (client) => {
    for (const r of restaurants) {
      await client.query(
        `INSERT INTO restaurants (
           id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           city = EXCLUDED.city,
           cuisine = EXCLUDED.cuisine,
           description = EXCLUDED.description,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           rating = EXCLUDED.rating,
           open_hours = EXCLUDED.open_hours,
           is_open = EXCLUDED.is_open,
           price_band = EXCLUDED.price_band`,
        [
          r.id,
          r.name,
          r.city,
          r.cuisine,
          r.description,
          r.lat,
          r.lng,
          r.rating,
          r.open_hours,
          r.is_open,
          r.price_band,
        ]
      );
    }

    for (let i = 0; i < dishes.length; i += BATCH_SIZE) {
      const batch = dishes.slice(i, i + BATCH_SIZE);
      const values: unknown[] = [];
      const placeholders = batch.map((d, idx) => {
        const base = idx * 10;
        values.push(
          d.id,
          d.restaurant_id,
          d.name,
          d.veg_type,
          d.jain_friendly,
          d.spice_level,
          d.allergens.map((a) => a.trim().toLowerCase()),
          d.price,
          d.prep_minutes,
          d.rating
        );
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10})`;
      });

      await client.query(
        `INSERT INTO dishes (
           id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
         )
         VALUES ${placeholders.join(", ")}
         ON CONFLICT (id) DO UPDATE SET
           restaurant_id = EXCLUDED.restaurant_id,
           name = EXCLUDED.name,
           veg_type = EXCLUDED.veg_type,
           jain_friendly = EXCLUDED.jain_friendly,
           spice_level = EXCLUDED.spice_level,
           allergens = EXCLUDED.allergens,
           price = EXCLUDED.price,
           prep_minutes = EXCLUDED.prep_minutes,
           rating = EXCLUDED.rating`,
        values
      );
    }
  });

  return { restaurants: restaurants.length, dishes: dishes.length };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  seedDatabase()
    .then(({ restaurants, dishes }) => {
      console.log(
        `[seed] Seeded ${restaurants} restaurants and ${dishes} dishes from ${config.datasetDir}`
      );
    })
    .catch((err) => {
      console.error("[seed] Seed failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closePool();
    });
}
