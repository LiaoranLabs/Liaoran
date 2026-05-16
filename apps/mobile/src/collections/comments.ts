import "../lib/crypto-polyfill";

import { createCommentsCollection } from "@liaoran/shared/collections/comments";
import { api } from "../api/client";
import { queryClient } from "../query-client";

const bundle = createCommentsCollection({ api, queryClient });
export const commentsCollection = bundle.collection;
export const loadCommentsForTask = bundle.loadCommentsForTask;
