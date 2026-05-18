import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll } from "vitest";

declare module "cloudflare:test" {
  interface ProvidedEnv {
    TEST_MIGRATIONS: D1Migration[];
  }
}

beforeAll(async () => {
  // Control-plane D1 starts empty per test file (isolatedStorage). The
  // migrations come in through vitest.config.ts via readD1Migrations.
  await applyD1Migrations(env.liaoran_control, env.TEST_MIGRATIONS);
});
