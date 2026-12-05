/**
 * The form of an MCP elicitation: `requested_schema` is a flat object whose properties are primitives or a list of
 * choices (MCP "elicitation/create"). A shape this does not know is asked as text rather than dropped.
 */
export interface ElicitationChoice {
  value: string;
  label: string;
}

export interface ElicitationField {
  name: string;
  label: string;
  description?: string;
  kind: 'text' | 'number' | 'integer' | 'boolean' | 'choice' | 'choices';
  required: boolean;
  choices: ElicitationChoice[];
  /** The input type a string's `format` asks for. */
  inputType: 'text' | 'email' | 'url' | 'date';
  schema: Record<string, unknown>;
}

/** What the person has entered: text as typed, a ticked box, or the picked choices. Absent = left alone. */
export type ElicitationValues = Record<string, string | boolean | string[] | undefined>;

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function choicesOf(schema: Record<string, unknown>): ElicitationChoice[] {
  if (Array.isArray(schema.enum)) {
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    return schema.enum.map((value, index) => ({ value: String(value), label: String(names[index] ?? value) }));
  }
  const options = Array.isArray(schema.oneOf) ? schema.oneOf : Array.isArray(schema.anyOf) ? schema.anyOf : [];
  return options.map(asRecord).filter((o) => o.const !== undefined)
    .map((o) => ({ value: String(o.const), label: String(o.title ?? o.const) }));
}

export function elicitationFields(request: Record<string, unknown>): ElicitationField[] {
  const schema = asRecord(request.requested_schema);
  const properties = asRecord(schema.properties);
  const required = Array.isArray(schema.required) ? schema.required : [];
  const order = Array.isArray(request.property_order) ? request.property_order.map(String) : [];
  const names = [...new Set([...order, ...Object.keys(properties)])].filter((name) => name in properties);
  return names.map((name) => {
    const property = asRecord(properties[name]);
    const isList = property.type === 'array';
    const choices = choicesOf(isList ? asRecord(property.items) : property);
    const kind: ElicitationField['kind'] = isList && choices.length > 0 ? 'choices'
      : choices.length > 0 ? 'choice'
        : property.type === 'boolean' || property.type === 'number' || property.type === 'integer' ? property.type
          : 'text';
    return {
      name,
      label: typeof property.title === 'string' ? property.title : name,
      description: typeof property.description === 'string' ? property.description : undefined,
      kind,
      required: required.includes(name),
      choices,
      inputType: property.format === 'email' ? 'email' : property.format === 'uri' ? 'url' : property.format === 'date' ? 'date' : 'text',
      schema: property,
    };
  });
}

export function defaultValues(fields: ElicitationField[]): ElicitationValues {
  const values: ElicitationValues = {};
  for (const { name, kind, schema } of fields) {
    const fallback = schema.default;
    if (fallback === undefined || fallback === null) continue;
    if (kind === 'boolean') values[name] = fallback === true;
    else if (kind === 'choices') values[name] = Array.isArray(fallback) ? fallback.map(String) : [];
    else values[name] = String(fallback);
  }
  return values;
}

const outside = (value: number, min: unknown, max: unknown) =>
  (typeof min === 'number' && value < min) || (typeof max === 'number' && value > max);

/** What would be sent, and the names of the fields that do not yet satisfy the schema. */
export function readForm(fields: ElicitationField[], values: ElicitationValues) {
  const content: Record<string, unknown> = {};
  const invalid: string[] = [];
  for (const { name, kind, required, schema } of fields) {
    const value = values[name];
    if (kind === 'boolean') {
      if (value !== undefined || required) content[name] = value === true;
    } else if (kind === 'choices') {
      const picked = Array.isArray(value) ? value : [];
      if (picked.length === 0 && !required) continue;
      if (picked.length === 0 || outside(picked.length, schema.minItems, schema.maxItems)) invalid.push(name);
      else content[name] = picked;
    } else {
      const text = typeof value === 'string' ? value : '';
      if (text === '') {
        if (required) invalid.push(name);
        continue;
      }
      if (kind === 'number' || kind === 'integer') {
        const number = Number(text);
        const wrong = !Number.isFinite(number) || (kind === 'integer' && !Number.isInteger(number)) || outside(number, schema.minimum, schema.maximum);
        if (wrong) invalid.push(name);
        else content[name] = number;
      } else if (kind === 'text' && outside(text.length, schema.minLength, schema.maxLength)) {
        invalid.push(name);
      } else {
        content[name] = text;
      }
    }
  }
  return { content, invalid };
}
