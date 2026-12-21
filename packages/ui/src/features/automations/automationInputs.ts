import type { Json } from '@interlock/core';
export function literalInputSchema(
  schema: Record<string, unknown>,
  paths: string[],
) {
  const result = structuredClone(schema);
  for (const path of paths) {
    let current = result;
    const parts = path.split('.');
    for (const [index, key] of parts.entries()) {
      const properties = current.properties as
        Record<string, unknown> | undefined;
      if (!properties || !Object.hasOwn(properties, key)) break;
      if (index === parts.length - 1) {
        properties[key] = {};
        break;
      }
      const child = properties[key];
      if (!child || typeof child !== 'object' || Array.isArray(child)) break;
      current = child as Record<string, unknown>;
    }
  }
  return result;
}

export function defaultInput(schema: Record<string, unknown>): Json {
  if (schema.default !== undefined) return schema.default as Json;
  if (schema.type === 'object') {
    const properties = (schema.properties ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    return Object.fromEntries(
      Object.entries(properties).flatMap(([key, property]) =>
        property.default !== undefined ||
        (schema.required as string[] | undefined)?.includes(key)
          ? [[key, defaultInput(property)]]
          : [],
      ),
    );
  }
  if (Array.isArray(schema.enum) && schema.enum.length)
    return schema.enum[0] as Json;
  return schema.type === 'string'
    ? ''
    : schema.type === 'number' || schema.type === 'integer'
      ? 0
      : schema.type === 'boolean'
        ? false
        : schema.type === 'array'
          ? []
          : null;
}
