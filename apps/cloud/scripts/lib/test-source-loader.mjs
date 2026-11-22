import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, resolve } from "node:path";
import ts from "typescript";

const transpiled = new Map();

function transpile(path) {
  if (!transpiled.has(path)) {
    transpiled.set(path, ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText);
  }
  return transpiled.get(path);
}

export function createTestSourceLoader(root, defaultFetch = globalThis.fetch) {
  function resolveImport(name, importer) {
    if (!name.startsWith(".") && !isAbsolute(name) && !name.startsWith("@liaoran/")) return name;
    return ts.resolveModuleName(name, importer, {
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    }, ts.sys).resolvedModule?.resolvedFileName ?? name;
  }

  return function load(file, dependencies = {}, fetcher = defaultFetch) {
    const entry = resolve(root, file);
    const mocks = new Map(Object.entries(dependencies).map(([name, value]) => [resolveImport(name, entry), value]));
    const modules = new Map();

    function evaluate(path) {
      if (modules.has(path)) return modules.get(path).exports;
      const module = { exports: {} };
      modules.set(path, module);
      const require = createRequire(path);
      new Function("exports", "module", "require", "fetch", transpile(path))(
        module.exports, module, (name) => {
          const dependency = resolveImport(name, path);
          if (mocks.has(dependency)) return mocks.get(dependency);
          if (isAbsolute(dependency) && /\.[cm]?tsx?$/.test(dependency)) {
            return evaluate(dependency);
          }
          return require(dependency);
        }, fetcher,
      );
      return module.exports;
    }

    return evaluate(entry);
  };
}
