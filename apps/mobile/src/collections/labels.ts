import "../lib/crypto-polyfill";

import { createLabelsCollection } from "@liaoran/shared/collections/labels";
import { api } from "../api/client";
import { queryClient } from "../query-client";

export const labelsCollection = createLabelsCollection({ api, queryClient });
