import "./crypto-polyfill";

import { createLocalFirstClient } from "@liaoran/shared";
import { localDb, offlineRuntime } from "../offline/runtime";

export const localFirstClient = createLocalFirstClient({
  db: localDb,
  sync: offlineRuntime,
});
