import { killWhileRunning } from "./processes.ts";

export type SandboxExecEvent =
  | { type: "stdout" | "stderr"; data: string }
  | { type: "complete"; exitCode: number }
  | { type: "error"; error: string };

export async function execStream(
  container: Container,
  command: string,
  options: { cwd: string; timeout?: number },
  synchronize?: () => Promise<void>,
  settled?: () => void,
) {
  const timeout = Math.max(1, Math.min(options.timeout ?? 300_000, 600_000));
  const process = await container.exec(
    [
      "timeout",
      "--signal=TERM",
      "--kill-after=5s",
      `${timeout / 1000}s`,
      "bash",
      "-lc",
      command,
    ],
    { cwd: options.cwd },
  );
  const kill = killWhileRunning(process);
  const timer = setTimeout(kill, timeout + 10_000);
  const encoder = new TextEncoder();
  const events = new TransformStream<Uint8Array, Uint8Array>();
  const writer = events.writable.getWriter();
  const send = (event: SandboxExecEvent) =>
    writer.write(encoder.encode(`${JSON.stringify(event)}\n`));
  const forward = async (
    stream: ReadableStream | null,
    type: "stdout" | "stderr",
  ) => {
    if (!stream) return;
    for await (const data of stream.pipeThrough(new TextDecoderStream()))
      await send({ type, data });
  };
  void writer.closed.catch(kill);
  void Promise.all([
    forward(process.stdout, "stdout"),
    forward(process.stderr, "stderr"),
    process.exitCode,
  ])
    .then(async ([, , exitCode]) => {
      await synchronize?.();
      await send({ type: "complete", exitCode });
      await writer.close();
    })
    .catch(async (error) => {
      kill();
      await process.exitCode.catch(() => {});
      await synchronize?.().catch(() => {});
      try {
        await send({ type: "error", error: String(error) });
        await writer.close();
      } catch {}
    })
    .finally(() => {
      clearTimeout(timer);
      settled?.();
    });
  return events.readable;
}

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
