import { Container } from "@cloudflare/containers";
import { Hono } from "hono";

export class AgentContainer extends Container {
  defaultPort = 8080;
  sleepAfter = "5m";
}

type Env = {
  AGENT_CONTAINER: DurableObjectNamespace<AgentContainer>;
};

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) =>
  c.json({ ok: true, source: "worker", ts: Date.now() }),
);

app.get("/container/health", async (c) => {
  const id = c.env.AGENT_CONTAINER.idFromName("singleton");
  const stub = c.env.AGENT_CONTAINER.get(id);
  return stub.fetch(new Request("http://container/health"));
});

export default app;
