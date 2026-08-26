

import { DurableObject } from "cloudflare:workers";

export { UserData } from "./user-data";


export { Sandbox } from "./agent/sandbox/do";

export class LiaoranTaskAgent extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    return new Response("LiaoranTaskAgent test stub", { status: 501 });
  }
}

export class UserWorkspace extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    return new Response("UserWorkspace test stub", { status: 501 });
  }
}

export default {
  async fetch(): Promise<Response> {
    return new Response("test-worker", { status: 200 });
  },
};
