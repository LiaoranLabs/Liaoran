// Hermes polyfill for MessageEvent / CloseEvent / ErrorEvent.
//
// RN 0.81 has native Event + EventTarget but not these subclasses;
// partysocket's cloneEventNode does `new MessageEvent(...)`. Two
// constraints fix the shape of this file:
//
//   1. `class Shim extends globalThis.Event {}` throws at module-eval
//      time on Hermes — so we use function constructors + setPrototypeOf
//      to chain through Event.prototype.
//   2. event-target-polyfill's dispatchEvent rejects anything where
//      `event instanceof Event` is false — so the prototype chain is
//      load-bearing, not cosmetic.
//   3. RN's native MessageEvent stores `data` as a prototype getter
//      backed by `_data`. Object.assign would only copy `_data` and
//      the WS chunks would silently lose their payload — readField
//      goes through the getter.

type EventLike = Record<string, unknown>;

function readField(src: EventLike | undefined, key: string): unknown {
  return src ? src[key] : undefined;
}

function defineEventSubclass(
  name: "MessageEvent" | "CloseEvent" | "ErrorEvent",
  build: (self: Record<string, unknown>, args: unknown[]) => void,
): void {
  const g = globalThis as unknown as Record<string, unknown>;
  function Shim(this: Record<string, unknown>, ...args: unknown[]) {
    build(this, args);
  }
  Object.defineProperty(Shim, "name", { value: name });
  const EventCtor = (g.Event as { prototype?: object } | undefined)?.prototype;
  if (EventCtor) {
    Object.setPrototypeOf(Shim.prototype, EventCtor);
  }
  g[name] = Shim;
}

defineEventSubclass("MessageEvent", (self, args) => {
  const [type, init] = args as [string, EventLike | undefined];
  self.type = String(type);
  self.data = readField(init, "data");
  self.origin = readField(init, "origin") ?? "";
  self.lastEventId = readField(init, "lastEventId") ?? "";
});

defineEventSubclass("CloseEvent", (self, args) => {
  const [code, reason, init] = args as [
    number,
    string | undefined,
    EventLike | undefined,
  ];
  self.type = "close";
  self.code = (readField(init, "code") as number | undefined) ?? code;
  self.reason =
    (readField(init, "reason") as string | undefined) ?? reason ?? "";
  self.wasClean = (readField(init, "wasClean") as boolean | undefined) ?? true;
});

defineEventSubclass("ErrorEvent", (self, args) => {
  const [error, init] = args as [unknown, EventLike | undefined];
  self.type = "error";
  self.error = readField(init, "error") ?? error;
  self.message =
    (readField(init, "message") as string | undefined) ??
    (error instanceof Error ? error.message : "");
});
