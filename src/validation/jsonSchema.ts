export type JsonSchemaNode = Record<string, unknown>;

function matchesType(value: unknown, expected: string): boolean {
  switch (expected) {
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    default:
      return false;
  }
}

function resolveLocalRef(ref: string, root: JsonSchemaNode): JsonSchemaNode {
  if (!ref.startsWith("#/")) {
    throw new Error(`Unsupported schema $ref '${ref}'`);
  }
  let cursor: unknown = root;
  for (const segment of ref.slice(2).split("/")) {
    if (typeof cursor !== "object" || cursor === null || !(segment in cursor)) {
      throw new Error(`Unresolvable schema $ref '${ref}'`);
    }
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor as JsonSchemaNode;
}

export function validateJsonSchema(
  instance: unknown,
  schema: JsonSchemaNode,
  rootSchema: JsonSchemaNode = schema,
  path = "$"
): string[] {
  if (typeof schema.$ref === "string") {
    return validateJsonSchema(
      instance,
      resolveLocalRef(schema.$ref, rootSchema),
      rootSchema,
      path
    );
  }

  const errors: string[] = [];
  if (typeof schema.type === "string" && !matchesType(instance, schema.type)) {
    return [`${path}: expected type '${schema.type}'`];
  }

  if ("const" in schema && instance !== schema.const) {
    errors.push(`${path}: must equal ${JSON.stringify(schema.const)}`);
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(instance)) {
    errors.push(`${path}: must be one of [${schema.enum.map(String).join(", ")}]`);
  }

  if (typeof instance === "string") {
    if (typeof schema.minLength === "number" && instance.length < schema.minLength) {
      errors.push(`${path}: string length must be >= ${schema.minLength}`);
    }
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(instance)) {
      errors.push(`${path}: does not match pattern '${schema.pattern}'`);
    }
  }

  if (typeof instance === "number") {
    if (typeof schema.minimum === "number" && instance < schema.minimum) {
      errors.push(`${path}: must be >= ${schema.minimum}`);
    }
    if (typeof schema.maximum === "number" && instance > schema.maximum) {
      errors.push(`${path}: must be <= ${schema.maximum}`);
    }
  }

  if (Array.isArray(instance)) {
    if (typeof schema.minItems === "number" && instance.length < schema.minItems) {
      errors.push(`${path}: array length must be >= ${schema.minItems}`);
    }
    if (typeof schema.maxItems === "number" && instance.length > schema.maxItems) {
      errors.push(`${path}: array length must be <= ${schema.maxItems}`);
    }
    if (schema.uniqueItems === true) {
      const seen = new Set(instance.map((item) => JSON.stringify(item)));
      if (seen.size !== instance.length) {
        errors.push(`${path}: array items must be unique`);
      }
    }
    if (typeof schema.items === "object" && schema.items !== null) {
      instance.forEach((elem, idx) => {
        errors.push(
          ...validateJsonSchema(elem, schema.items as JsonSchemaNode, rootSchema, `${path}[${idx}]`)
        );
      });
    }
  }

  if (typeof instance === "object" && instance !== null && !Array.isArray(instance)) {
    const obj = instance as Record<string, unknown>;
    const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
    for (const reqKey of required) {
      if (!(reqKey in obj) || obj[reqKey] === undefined) {
        errors.push(`${path}: missing required property '${reqKey}'`);
      }
    }

    const props =
      typeof schema.properties === "object" && schema.properties !== null
        ? (schema.properties as Record<string, JsonSchemaNode>)
        : {};

    for (const [key, val] of Object.entries(obj)) {
      if (key in props) {
        errors.push(...validateJsonSchema(val, props[key]!, rootSchema, `${path}.${key}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: unexpected property '${key}'`);
      } else if (
        typeof schema.additionalProperties === "object" &&
        schema.additionalProperties !== null
      ) {
        errors.push(
          ...validateJsonSchema(
            val,
            schema.additionalProperties as JsonSchemaNode,
            rootSchema,
            `${path}.${key}`
          )
        );
      }
    }
  }

  return errors;
}
