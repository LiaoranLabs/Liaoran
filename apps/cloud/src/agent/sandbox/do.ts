
import { Sandbox as SandboxBase } from "@cloudflare/sandbox";

export class Sandbox extends SandboxBase {

  isContainerRunning(): boolean {
    return this.ctx.container?.running === true;
  }
}
