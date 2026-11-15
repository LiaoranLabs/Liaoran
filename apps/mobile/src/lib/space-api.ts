import { useMemo } from "react";
import { apiForSpace } from "../api/client";
import { useSpaceSnapshot } from "../stores/space-store";

export function useSpaceApi() {
  const snapshot = useSpaceSnapshot();
  return useMemo(() => apiForSpace(snapshot), [snapshot]);
}
