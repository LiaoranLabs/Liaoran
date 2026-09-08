import type {
  ModelDefinition,
  ModelMetadata,
  ModelRegistrySnapshot,
  PropertyMetadata,
  SchemaDefinition,
} from "./types.ts";

function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copy) as T;
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, copy(entry)]),
    ) as T;
  return value;
}

function snapshotOf(
  input: SchemaDefinition | ModelRegistrySnapshot,
): ModelRegistrySnapshot {
  const models: ModelRegistrySnapshot["models"] = Object.create(null);
  for (const [name, definition] of Object.entries(input.models)) {
    if ("meta" in definition && "properties" in definition) {
      models[name] = copy(definition);
      continue;
    }
    const model = copy(definition as ModelDefinition);
    const { fields = {}, relations = {}, ...options } = model;
    const meta: ModelMetadata = {
      ...options,
      name,
      loadStrategy: model.loadStrategy ?? "instant",
    };
    const properties: Record<string, PropertyMetadata> =
      Object.create(null);
    for (const [field, config] of Object.entries(fields)) {
      const { type: _type, ephemeral, ...attributes } = config;
      properties[field] = {
        ...attributes,
        type: ephemeral ? "ephemeralProperty" : "property",
      };
    }
    if (!Object.hasOwn(properties, meta.primaryKey ?? "id"))
      properties[meta.primaryKey ?? "id"] = { type: "property" };
    for (const [field, relation] of Object.entries(relations)) {
      const {
        model,
        kind,
        type,
        ephemeral: _ephemeral,
        ...attributes
      } = relation;
      const relationType = kind ?? type ?? "reference";
      const normalizedType =
        relationType === "belongsTo"
          ? "reference"
          : relationType === "hasMany"
            ? "referenceCollection"
            : relationType === "manyToMany"
              ? "referenceArray"
              : relationType;
      properties[field] = {
        ...attributes,
        type: normalizedType,
        referenceModel: model,
      };
    }
    models[name] = { meta, properties };
  }
  return { models };
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => key !== "serializer")
        .map((key) => [
          key,
          stableValue((value as Record<string, unknown>)[key]),
        ]),
    );
  return value;
}

export function computeSchemaHash(
  input: SchemaDefinition | ModelRegistrySnapshot,
): string {
  const snapshot = snapshotOf(input);
  for (const model of Object.values(snapshot.models)) {
    if (model.meta.indexes)
      model.meta.indexes = [...model.meta.indexes].sort((a, b) =>
        JSON.stringify(stableValue(a)).localeCompare(
          JSON.stringify(stableValue(b)),
        ),
      );
  }
  const text = JSON.stringify(stableValue(snapshot));
  // FNV-1a over the canonical schema's UTF-16 units keeps persisted schema IDs stable.
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index++)
    hash = BigInt.asUintN(
      64,
      (hash ^ BigInt(text.charCodeAt(index))) * 0x100000001b3n,
    );
  return hash.toString(16).padStart(16, "0");
}

export class ModelRegistry {
  private readonly data: ModelRegistrySnapshot;
  private readonly hash: string;

  constructor(
    schema: SchemaDefinition | ModelRegistrySnapshot = { models: {} },
  ) {
    this.data = snapshotOf(schema);
    this.hash = computeSchemaHash(this.data);
  }

  static getPropertyNames(_name: string): string[] {
    return [];
  }
  static getModelNames(): string[] {
    return [];
  }
  static hasModel(_name: string): boolean {
    return false;
  }
  static getSchemaHash(): string {
    return computeSchemaHash({ models: {} });
  }
  static snapshot(): ModelRegistrySnapshot {
    return { models: {} };
  }

  getSchemaHash(): string {
    return this.hash;
  }
  snapshot(): ModelRegistrySnapshot {
    return copy(this.data);
  }
  hasModel(name: string): boolean {
    return Object.hasOwn(this.data.models, name);
  }
  private lookup(
    name: string,
  ): ModelRegistrySnapshot["models"][string] | undefined {
    return this.hasModel(name) ? this.data.models[name] : undefined;
  }
  getModelNames(): string[] {
    return Object.keys(this.data.models).sort();
  }
  getModelMetadata(name: string): ModelMetadata | undefined {
    const model = this.lookup(name);
    return model ? copy(model.meta) : undefined;
  }
  getModelMetadataEntries(): [string, ModelMetadata][] {
    return this.getModelNames().map((name) => [
      name,
      this.getModelMetadata(name)!,
    ]);
  }
  getModelProperties(name: string): Map<string, PropertyMetadata> {
    return new Map(
      Object.entries(copy(this.lookup(name)?.properties ?? {})),
    );
  }
  getPropertyNames(name: string): string[] {
    return Object.keys(this.lookup(name)?.properties ?? {}).sort();
  }
  getPrimaryKey(name: string): string {
    return this.lookup(name)?.meta.primaryKey ?? "id";
  }
  getBootstrapModelNames(): string[] {
    return this.getModelNames().filter(
      (name) => this.data.models[name]!.meta.loadStrategy === "instant",
    );
  }
  getPartialModelNames(): string[] {
    return this.getModelNames().filter(
      (name) => this.data.models[name]!.meta.loadStrategy === "partial",
    );
  }
  getEagerHydrationModelNames(): string[] {
    return this.getModelNames().filter((name) => {
      const meta = this.data.models[name]!.meta;
      return (
        meta.loadStrategy === "instant" ||
        (meta.loadStrategy === "partial" && meta.partialLoadMode === "full")
      );
    });
  }
  getModel(name: string): ModelDefinition | undefined {
    const model = this.lookup(name);
    if (!model) return undefined;
    const fields = Object.fromEntries(
      Object.entries(model.properties).map(([field, property]) => [
        field,
        copy(property),
      ]),
    );
    return { ...copy(model.meta), fields };
  }
  getAllModels(): ModelDefinition[] {
    return this.getModelNames().map((name) => this.getModel(name)!);
  }
  getBootstrapModels(): ModelDefinition[] {
    return this.getBootstrapModelNames().map(
      (name) => this.getModel(name)!,
    );
  }
  getPartialModels(): ModelDefinition[] {
    return this.getPartialModelNames().map((name) => this.getModel(name)!);
  }
}
