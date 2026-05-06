// 2d.1 spike: prove a Node script inside the CF Sandbox container can
// reach Ollama and get a real LLM response. No pi-agent-core wiring
// yet — that's 2d.2 once this round-trip is verified.

const baseUrl = process.env.OLLAMA_BASE_URL ?? "http://host.docker.internal:11434";
const model = process.env.MODEL ?? "qwen3.6:35b-a3b-nvfp4";
const prompt = process.env.PROMPT ?? "Reply with one word.";

try {
  const res = await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, prompt, stream: false }),
  });
  const data = await res.json();
  console.log(
    JSON.stringify({
      ok: res.ok,
      status: res.status,
      response: data.response ?? null,
      total_duration_ms: data.total_duration
        ? Math.round(data.total_duration / 1e6)
        : null,
      eval_count: data.eval_count ?? null,
    }),
  );
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    }),
  );
  process.exit(1);
}
