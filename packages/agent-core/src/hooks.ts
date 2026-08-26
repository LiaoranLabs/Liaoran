

type HookPayload = Record<string, unknown>;
type HookHandler = (payload: HookPayload) => Promise<void> | void;

const handlers = new Map<string, HookHandler[]>();

function on(event: string, handler: HookHandler): void {
  if (!handlers.has(event)) handlers.set(event, []);
  handlers.get(event)!.push(handler);
}

function off(event: string, handler: HookHandler): void {
  const list = handlers.get(event);
  if (!list) return;
  const idx = list.indexOf(handler);
  if (idx >= 0) list.splice(idx, 1);
}

async function emit(event: string, payload: HookPayload): Promise<void> {
  const list = handlers.get(event);
  if (!list || list.length === 0) return;

  const results = await Promise.allSettled(
    list.map((handler) => {
      try {
        return Promise.resolve(handler(payload));
      } catch (err) {
        return Promise.reject(err);
      }
    })
  );

  for (const result of results) {
    if (result.status === "rejected") {
      console.warn(`[hooks] ${event} handler failed:`, result.reason);
    }
  }
}


export const hooks = { on, off, emit };
