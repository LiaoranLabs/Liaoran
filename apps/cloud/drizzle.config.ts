import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/db/control/schema.ts", "./src/db/user/schema.ts"],
  out: "./migrations/postgres",
});
