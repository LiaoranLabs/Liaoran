import { Workspace, type WorkspaceOptions } from "@cloudflare/computer";

type FileMutations = Pick<
  Workspace["fs"],
  "writeFile" | "mkdir" | "rm" | "rename" | "symlink" | "chmod"
>;

export class UserComputer extends Workspace {
  readonly rawFs: Workspace["fs"];
  private readonly controlledFs: Workspace["fs"];

  constructor(
    options: WorkspaceOptions,
    mutations: FileMutations,
    currentFilesystem?: () => Workspace["fs"],
  ) {
    super(options);
    this.rawFs = super.fs;
    this.controlledFs = new Proxy(this.rawFs, {
      get(target, property) {
        if (Object.hasOwn(mutations, property))
          return Reflect.get(mutations, property);
        const files = currentFilesystem?.() ?? target;
        const value = Reflect.get(files, property, files);
        return typeof value === "function" ? value.bind(files) : value;
      },
    });
  }

  override get fs() {
    return this.controlledFs ?? super.fs;
  }
}
