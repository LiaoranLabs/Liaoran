import type { SandboxCommandJob } from "./command-job";

export interface SandboxExecOptions {
  cwd?: string;
  timeout?: number;
  job: { id: string; agentTaskId: string; waitMs: number };
}

const encoder = new TextEncoder();

export const encodeExecEvent = (event: SandboxExecEvent) =>
  encoder.encode(`${JSON.stringify(event)}\n`);

export type SandboxExecEvent =
  | { type: "stdout" | "stderr"; data: string }
  | { type: "job"; job: SandboxCommandJob };

export async function* readExecEvents(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<SandboxExecEvent> {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  let pending = "";
  try {
    if (signal.aborted) throw signal.reason;
    while (true) {
      const { value, done } = await reader.read();
      if (signal.aborted) throw signal.reason;
      if (done) break;
      pending += value;
      let end: number;
      while ((end = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        if (line) yield JSON.parse(line) as SandboxExecEvent;
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
