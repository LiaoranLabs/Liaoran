import { loadAiEnvironment } from "./lib/ai-environment.mjs";
import { resetBilling } from "./lib/billing-reset.mjs";
import { connectionStringFor } from "./lib/postgres-connection.mjs";

try {
  const args = process.argv.slice(2);
  const prefix = "--confirm=";
  if (args.some((arg) => arg !== "--local" && !arg.startsWith(prefix)))
    throw new Error("Usage: db:reset-billing [--local] [--confirm=<database>]");
  const local = args.includes("--local");
  const env = await loadAiEnvironment(local);
  const result = await resetBilling({
    connectionString: await connectionStringFor(local),
    confirm: args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length),
    stripeSecretKey: env.STRIPE_SECRET_KEY || undefined,
    stripeApiBaseUrl: env.STRIPE_API_BASE_URL || undefined,
  });
  const { applied, stripeSubscriptions, storeSubscriptions } = result;
  console.log(`Database: ${result.database}`);
  for (const [table, count] of Object.entries(result.deleted))
    console.log(`${applied ? "Deleted" : "Would delete"} ${count} row(s) from ${table}`);
  console.log(
    `${applied ? "Cleared" : "Would clear"} the Stripe customer on ${result.entitlements} user_entitlements row(s)`,
  );
  if (stripeSubscriptions)
    console.log(
      result.cancelsStripe
        ? `${applied ? "Cancelled" : "Would cancel"} ${stripeSubscriptions} Stripe test subscription(s)`
        : `${stripeSubscriptions} Stripe subscription(s) stay active at Stripe and will be recorded again on the next sync; set STRIPE_SECRET_KEY to a test key to cancel them`,
    );
  if (storeSubscriptions)
    console.log(
      `${storeSubscriptions} active store subscription(s) will be recorded again on the next RevenueCat sync; they end in the store`,
    );
  console.log(
    applied
      ? "Billing data reset. Plan grants and usage records were kept"
      : `Nothing was changed. Re-run with --confirm=${result.database} to apply`,
  );
} catch (error) {
  console.error(`Billing reset failed: ${error.message}`);
  process.exitCode = 1;
}
