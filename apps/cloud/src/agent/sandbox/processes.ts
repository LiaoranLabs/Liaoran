export const CURRENT_PROCESS = `current() {
  read -r pid boot 2>/dev/null <"$1/pid" &&
    [ "$boot" = "$(cat /proc/sys/kernel/random/boot_id)" ]
}`;

const START = `${CURRENT_PROCESS}
dir=$1; spec=$2; shift 2
current "$dir" && kill -0 "$pid" 2>/dev/null && exit 0
mkdir -p "$dir" && rm -f "$dir/pid" && printf '%s' "$spec" >"$dir/spec"
setsid sh -c 'echo "$$ $(cat /proc/sys/kernel/random/boot_id)" >"$0/pid"; exec "$@"' \\
  "$dir" "$@" >"$dir/log" 2>&1`;

export async function capture(
  container: Container,
  argv: string[],
  options?: ContainerExecOptions,
) {
  options?.signal?.throwIfAborted();
  const output = await (await container.exec(argv, options)).output();
  const stdout = new TextDecoder().decode(output.stdout);
  if (output.exitCode !== 0) {
    throw new Error(
      new TextDecoder().decode(output.stderr) ||
        `Command exited with ${output.exitCode}`,
    );
  }
  return stdout.trim();
}

export function killWhileRunning(process: ExecProcess) {
  let exited = false;
  const markExited = () => {
    exited = true;
  };
  process.exitCode.then(markExited, markExited);
  return () => {
    if (exited) return;
    process.kill();
    exited = true;
  };
}

export async function startProcess(
  container: Container,
  dir: string,
  argv: string[],
  cwd?: string,
  spec = "",
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  await container.exec(["sh", "-c", START, "sh", dir, spec, ...argv], {
    cwd,
    signal,
    stdout: "ignore",
    stderr: "ignore",
  });
}

export const processSpec = (cwd: string, command: string) =>
  `\`${command}\` in ${cwd}`;

export function runningProcess(container: Container, dir: string, signal?: AbortSignal) {
  return capture(container, [
    "sh",
    "-c",
    `${CURRENT_PROCESS}
if current "$1" && kill -0 "$pid" 2>/dev/null; then cat "$1/spec" 2>/dev/null; fi
true`,
    "sh",
    dir,
  ], { signal });
}

export async function processStatus(container: Container, dir: string, signal?: AbortSignal) {
  return capture(container, [
    "sh",
    "-c",
    `${CURRENT_PROCESS}
if ! current "$1"; then echo starting
elif kill -0 "$pid" 2>/dev/null; then echo running
else echo exited; fi
tail -c 2000 "$1/log" 2>/dev/null || true`,
    "sh",
    dir,
  ], { signal });
}

export function connectedTunnelUrl(container: Container, dir: string, signal?: AbortSignal) {
  return capture(container, [
    "sh",
    "-c",
    `${CURRENT_PROCESS}
if current "$1" && kill -0 "$pid" 2>/dev/null && grep -q 'Registered tunnel connection' "$1/log" 2>/dev/null
then grep -o -m1 -E 'https://[a-z0-9-]+\\.trycloudflare\\.com' "$1/log" || true
fi`,
    "sh",
    dir,
  ], { signal });
}

export function wait(ms = 500) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
