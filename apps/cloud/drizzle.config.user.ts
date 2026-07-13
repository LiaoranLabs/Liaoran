import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "../../packages/shared/src/db/user/schema.ts",
  out: "./migrations/user",
});
