import "../lib/crypto-polyfill";

import { createCommentsCollection } from "@liaoran/shared/collections/comments";
import { api } from "../api/client";
import { offlineRuntime } from "../offline/runtime";
import { queryClient } from "../query-client";

const bundle = createCommentsCollection({ api, queryClient, offline: offlineRuntime });
export const commentsCollection = bundle.collection;
export const loadCommentsForTask = bundle.loadCommentsForTask;
