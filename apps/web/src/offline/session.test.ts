import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { bindOfflineSession } from "./runtime";
import { offlineSessionQuery } from "./session";

vi.mock("./runtime", () => ({ bindOfflineSession: vi.fn() }));

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const bind = vi.mocked(bindOfflineSession);

afterEach(() => {
  client.clear();
  bind.mockReset();
});

it("keeps the same workspace bound across session updates, focus and reconnect", async () => {
  await client.fetchQuery(offlineSessionQuery("user-1"));
  const observer = new QueryObserver(client, offlineSessionQuery("user-1"));
  const unsubscribe = observer.subscribe(() => undefined);
  observer.setOptions(offlineSessionQuery("user-1"));
  client.getQueryCache().onFocus();
  client.getQueryCache().onOnline();
  expect(observer.getCurrentResult().data).toBe("user-1");
  expect(bind).toHaveBeenCalledTimes(1);
  observer.setOptions(offlineSessionQuery("user-2"));
  expect(observer.getCurrentResult().data).toBeUndefined();
  expect(await client.fetchQuery(offlineSessionQuery("user-2"))).toBe("user-2");
  expect(bind).toHaveBeenCalledTimes(2);
  unsubscribe();
});

it("clears an initial workspace connection failure on reconnect", async () => {
  bind.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const observer = new QueryObserver(client, offlineSessionQuery("user-1"));
  const unsubscribe = observer.subscribe(() => undefined);
  await expect(client.fetchQuery(offlineSessionQuery("user-1"))).rejects.toThrow(
    "Failed to fetch",
  );
  expect(observer.getCurrentResult().isError).toBe(true);
  client.getQueryCache().onOnline();
  expect(bind).toHaveBeenCalledTimes(2);
  await client.fetchQuery(offlineSessionQuery("user-1"));
  expect(observer.getCurrentResult().error).toBeNull();
  expect(observer.getCurrentResult().data).toBe("user-1");
  unsubscribe();
});

it("cancels a pending workspace request when the session ends", () => {
  const observer = new QueryObserver(client, offlineSessionQuery("user-1"));
  const unsubscribe = observer.subscribe(() => undefined);
  const signal = bind.mock.calls[0][1];
  expect(signal.aborted).toBe(false);
  observer.setOptions(offlineSessionQuery(null));
  expect(signal.aborted).toBe(true);
  expect(bind).toHaveBeenCalledTimes(1);
  unsubscribe();
});
