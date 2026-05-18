import "../lib/crypto-polyfill";

import { createSectionsCollection } from "@liaoran/shared/collections/sections";
import { api } from "../api/client";
import { queryClient } from "../query-client";

export const sectionsCollection = createSectionsCollection({ api, queryClient });
