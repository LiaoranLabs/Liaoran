import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SandboxAddon } from "@cloudflare/sandbox/xterm";
import "@xterm/xterm/css/xterm.css";
import { sandboxApiBase, type SandboxTarget } from "@/hooks/use-sandbox";

/**
 * Interactive terminal into the project workbench ("user" session —
 * shell state isolated from agent runs, filesystem shared). Cookie
 * auth rides the WS upgrade; opening the terminal revives a stopped
 * workbench server-side (restore-on-touch).
 *
 * FitAddon is load-bearing: without it xterm renders its default
 * 80×24 grid (360px tall) inside our shorter container — the bottom
 * rows are clipped and can never be scrolled to, and the remote PTY
 * wraps against dimensions the viewport doesn't have. fit() sizes the
 * grid to the container and SandboxAddon relays the resize to the PTY.
 */
export function SandboxTerminal({
  target,
  className = "h-72",
}: {
  target: SandboxTarget;
  /** Height/layout override — the full-page workbench passes h-full. */
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const base = sandboxApiBase(target);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const terminal = new Terminal({ cursorBlink: true, fontSize: 13 });
    const fit = new FitAddon();
    const addon = new SandboxAddon({
      // The route already encodes the workbench; ignore the
      // addon-supplied ids and hit our API path directly.
      getWebSocketUrl: ({ origin }) => `${origin}/api${base}/terminal`,
    });
    terminal.open(host);
    terminal.loadAddon(fit);
    terminal.loadAddon(addon);
    // Size the grid BEFORE connecting so the PTY starts with the real
    // viewport dimensions (SandboxAddon sends a resize on "ready").
    fit.fit();
    addon.connect({ sandboxId: base });
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);
    return () => {
      observer.disconnect();
      addon.disconnect();
      terminal.dispose();
    };
  }, [base]);

  return (
    <div
      ref={hostRef}
      className={`w-full overflow-hidden rounded-md bg-black ${className}`}
    />
  );
}
