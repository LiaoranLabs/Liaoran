import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/db/schema/global.ts", "./src/db/schema/tenant.ts"],
  out: "./migrations/postgres",
});
