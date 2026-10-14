import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    agentEvalReportUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const out = resolve(
    process.env.AGENT_EVAL_OUT ??
      join(".tmp", "agent-eval", new Date().toISOString().replaceAll(":", "-")),
  );
  await mkdir(out, { recursive: true, mode: 0o700 });
  const summary: Record<string, unknown>[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { file, data, summaryRow } = JSON.parse(body) as {
      file?: string;
      data?: unknown;
      summaryRow?: Record<string, unknown>;
    };
    if (file)
      await writeFile(
        join(out, file.replace(/[^\w.-]/g, "_")),
        JSON.stringify(data, null, 2),
        { mode: 0o600 },
      );
    if (summaryRow) summary.push(summaryRow);
    response.end("ok");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  project.provide("agentEvalReportUrl", `http://127.0.0.1:${port}`);
  return async () => {
    server.close();
    if (summary.length === 0) return;
    await writeFile(join(out, "summary.json"), JSON.stringify(summary, null, 2), {
      mode: 0o600,
    });
    console.table(summary);
    console.log(`Agent eval reports: ${out}`);
  };
}
