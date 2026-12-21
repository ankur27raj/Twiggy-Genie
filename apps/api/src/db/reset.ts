import { closePool, query } from "./pool.js";
import { runMigrations } from "./migrate.js";
import { seedDatabase } from "./seed.js";

/**
 * Safe reset script for local/staging databases:
 * Clears user/transactional tables while preserving schema, then re-seeds catalog.
 * Refuses to run when NODE_ENV=production unless --force is passed.
 */
async function main() {
  const force = process.argv.includes("--force");
  if (process.env.NODE_ENV === "production" && !force) {
    throw new Error(
      "Refusing to run db:reset in production without --force flag."
    );
  }

  await runMigrations();
  await query(`
    TRUNCATE TABLE
      order_items,
      orders,
      order_confirmations,
      cart_items,
      auth_tokens,
      users,
      dishes,
      restaurants
    CASCADE;
  `);
  const counts = await seedDatabase();
  console.log(
    `[reset] Reset complete. Re-seeded ${counts.restaurants} restaurants and ${counts.dishes} dishes.`
  );
}

main()
  .catch((err) => {
    console.error("[reset] Failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
