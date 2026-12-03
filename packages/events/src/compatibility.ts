/**
 * The compatibility rule of DM-00 §16, BACKWARD: a consumer on the new schema can read every
 * message written under the old one. Only optional fields (or fields with a default) may be
 * added; nothing may be removed, retyped, renamed or made required.
 *
 * Works on the JSON Schemas `EventDefinition.jsonSchema` produces, and is strict by design: a
 * change it does not recognise as safe is reported.
 */
export function incompatibilities(
  older: Readonly<Record<string, unknown>>,
  newer: Readonly<Record<string, unknown>>,
): string[] {
  const problems: string[] = [];
  compare(older, newer, '', problems);
  return problems;
}

const COMPARED_SEPARATELY = new Set(['properties', 'required', 'enum', 'items', 'default']);
const DOCUMENTATION = new Set(['$schema', 'title', 'description', 'examples']);

function compare(older: unknown, newer: unknown, at: string, problems: string[]): void {
  if (!isRecord(older) || !isRecord(newer)) {
    if (!sameJson(older, newer)) problems.push(`${at || '(root)'}: changed`);
    return;
  }
  for (const key of new Set([...Object.keys(older), ...Object.keys(newer)])) {
    if (COMPARED_SEPARATELY.has(key) || DOCUMENTATION.has(key)) continue;
    if (!sameJson(older[key], newer[key])) problems.push(`${at || '(root)'}: ${key} changed`);
  }

  const oldProps = isRecord(older['properties']) ? older['properties'] : {};
  const newProps = isRecord(newer['properties']) ? newer['properties'] : {};
  for (const [name, schema] of Object.entries(oldProps)) {
    if (!Object.hasOwn(newProps, name)) problems.push(`${at}/${name}: removed`);
    else compare(schema, newProps[name], `${at}/${name}`, problems);
  }
  const oldRequired = new Set(stringList(older['required']));
  for (const name of stringList(newer['required'])) {
    if (oldRequired.has(name)) continue;
    problems.push(
      Object.hasOwn(oldProps, name)
        ? `${at}/${name}: made required`
        : `${at}/${name}: added as required`,
    );
  }

  const newRequired = new Set(stringList(newer['required']));
  for (const name of oldRequired) {
    // A producer could then stop sending it, which is a removal.
    if (Object.hasOwn(newProps, name) && !newRequired.has(name)) {
      problems.push(`${at}/${name}: made optional`);
    }
  }

  if ('enum' in older || 'enum' in newer) {
    const oldValues = list(older['enum']);
    const newValues = list(newer['enum']);
    if (oldValues === undefined) problems.push(`${at}: enum added`);
    if (newValues !== undefined && oldValues?.some((value) => !newValues.includes(value))) {
      problems.push(`${at}: enum value removed`);
    }
  }
  if ('items' in older || 'items' in newer)
    compare(older['items'], newer['items'], `${at}[]`, problems);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
}

function list(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

function sameJson(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  if (value === undefined) return 'undefined';
  return JSON.stringify(value, (_key, v: unknown) =>
    isRecord(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v,
  );
}
