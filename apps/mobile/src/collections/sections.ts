import "../lib/crypto-polyfill";

import { createSectionsCollection } from "@liaoran/shared/collections/sections";
import { api } from "../api/client";
import { offlineRuntime } from "../offline/runtime";
import { queryClient } from "../query-client";

export const sectionsCollection = createSectionsCollection({ api, queryClient, offline: offlineRuntime });
