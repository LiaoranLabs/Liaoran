import { runMigrationCli } from "./lib/postgres-migrations.mjs";

await runMigrationCli({ freshOnly: true });
