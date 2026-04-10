import { useCallback, useEffect, useRef, useState } from "react";
import { useWsSubscription } from "@/hooks/use-ws";

const BUCKET_COUNT = 15;
const BUCKET_INTERVAL_MS = 10_000;
const BLOCKS = "\u2581\u2582\u2583\u2584\u2585\u2586\u2587\u2588"; // ▁▂▃▄▅▆▇█

interface ActivitySparklineProps {
  boardId: string;
  className?: string;
}

export function ActivitySparkline({ boardId, className }: ActivitySparklineProps) {
  const bucketsRef = useRef<number[]>(new Array(BUCKET_COUNT).fill(0));
  const currentCountRef = useRef(0);
  const [sparkline, setSparkline] = useState("");
  const [eventsPerMin, setEventsPerMin] = useState(0);

  // Count agent events
  useWsSubscription(
    useCallback(
      (msg) => {
        if (
          msg.type === "agent.log" ||
          msg.type === "agent.started" ||
          msg.type === "agent.completed" ||
          msg.type === "agent.failed" ||
          msg.type === "agent.queued"
        ) {
          currentCountRef.current++;
        }
      },
      []
    )
  );

  // Rotate buckets and update sparkline
  useEffect(() => {
    const id = setInterval(() => {
      const buckets = bucketsRef.current;
      buckets.push(currentCountRef.current);
      if (buckets.length > BUCKET_COUNT) buckets.shift();
      currentCountRef.current = 0;

      const max = Math.max(1, ...buckets);
      const line = buckets
        .map((v) => BLOCKS[Math.min(7, Math.floor((v / max) * 7))])
        .join("");
      setSparkline(line);

      // Events per minute: sum all buckets / (bucket_count * interval_s / 60)
      const total = buckets.reduce((a, b) => a + b, 0);
      const windowMinutes = (BUCKET_COUNT * BUCKET_INTERVAL_MS) / 60_000;
      setEventsPerMin(Math.round(total / windowMinutes));
    }, BUCKET_INTERVAL_MS);

    return () => clearInterval(id);
  }, []);

  if (!sparkline || eventsPerMin === 0) return null;

  return (
    <div className={className} title={`${eventsPerMin} agent events/min`}>
      <span className="font-mono text-xs text-muted-foreground tracking-tighter">
        {sparkline}
      </span>
      <span className="ml-1 text-[10px] text-muted-foreground">
        {eventsPerMin}/m
      </span>
    </div>
  );
}
