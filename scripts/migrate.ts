import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connect } from "../src/db/connect";

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ontbreekt");
  const { db, close } = connect(undefined, 1);
  await migrate(db, { migrationsFolder: "./drizzle" });
  await close();
  // Geld privé: eigen schema hb, eigen migraties
  const { hbDb } = await import("../src/lib/hb/server");
  const { migrate: migrateHb } = await import("../src/lib/hb/db/index");
  const hb = hbDb();
  await migrateHb(hb);
  await (hb.driver as { end?: () => Promise<void> }).end?.();
  console.log("Migraties uitgevoerd");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
