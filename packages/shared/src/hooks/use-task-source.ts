import { useMutation, useQuery } from "@tanstack/react-query";
import type { HttpClient } from "../http/types.ts";
import type { LocalFirstClient } from "../local-db/client.ts";
import { fetchTaskSource, syncTaskFromSource } from "../util/task-source.ts";

export function useTaskSource({
  taskId,
  locale,
  api,
  client,
}: {
  taskId: string;
  locale: string;
  api: Pick<HttpClient, "get">;
  client: LocalFirstClient;
}) {
  const query = useQuery({
    queryKey: ["task-source", taskId, locale],
    queryFn: ({ signal }) => fetchTaskSource(api, taskId, signal),
    enabled: !!taskId,
  });
  const sync = useMutation({
    mutationFn: () => syncTaskFromSource(client, api, taskId),
  });
  return { source: query.data?.source ?? null, sync };
}
