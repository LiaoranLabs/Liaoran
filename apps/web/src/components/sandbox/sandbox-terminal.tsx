import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SandboxAddon } from "@cloudflare/sandbox/xterm";
import "@xterm/xterm/css/xterm.css";
import { sandboxApiBase, type SandboxTarget } from "@/hooks/use-sandbox";


export function SandboxTerminal({
  target,
  className = "h-72",
}: {
  target: SandboxTarget;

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


      getWebSocketUrl: ({ origin }) => `${origin}/api${base}/terminal`,
    });
    terminal.open(host);
    terminal.loadAddon(fit);
    terminal.loadAddon(addon);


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
