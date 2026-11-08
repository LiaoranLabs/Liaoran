const CURRENT = `current() {
  read -r pid boot 2>/dev/null <"$1/pid" &&
    [ "$boot" = "$(cat /proc/sys/kernel/random/boot_id)" ]
}`;

const START = `${CURRENT}
dir=$1; shift
current "$dir" && kill -0 "$pid" 2>/dev/null && exit 0
mkdir -p "$dir" && rm -f "$dir/pid"
setsid sh -c 'echo "$$ $(cat /proc/sys/kernel/random/boot_id)" >"$0/pid"; exec "$@"' \\
  "$dir" "$@" >"$dir/log" 2>&1`;

export async function capture(
  container: Container,
  argv: string[],
  options?: ContainerExecOptions,
) {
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

export async function startProcess(
  container: Container,
  dir: string,
  argv: string[],
  cwd?: string,
) {
  await container.exec(["sh", "-c", START, "sh", dir, ...argv], {
    cwd,
    stdout: "ignore",
    stderr: "ignore",
  });
}

export async function processStatus(container: Container, dir: string) {
  return capture(container, [
    "sh",
    "-c",
    `${CURRENT}
if ! current "$1"; then echo starting
elif kill -0 "$pid" 2>/dev/null; then echo running
else echo exited; fi
tail -c 2000 "$1/log" 2>/dev/null || true`,
    "sh",
    dir,
  ]);
}

export function connectedTunnelUrl(container: Container, dir: string) {
  return capture(container, [
    "sh",
    "-c",
    `${CURRENT}
if current "$1" && kill -0 "$pid" 2>/dev/null && grep -q 'Registered tunnel connection' "$1/log" 2>/dev/null
then grep -o -m1 -E 'https://[a-z0-9-]+\\.trycloudflare\\.com' "$1/log" || true
fi`,
    "sh",
    dir,
  ]);
}

export function wait(ms = 500) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
