import type { z } from 'zod'

type Path = PropertyKey[]
type Container = Record<PropertyKey, unknown>

const formatPath = (path: Path) =>
  path.reduce<string>(
    (text, key) => (typeof key === 'number' ? `${text}[]` : text ? `${text}.${String(key)}` : String(key)),
    ''
  )

// Later array items and deeper paths first, so removing one never shifts the next.
function byRemovalOrder(a: Path, b: Path): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const left = a[i]
    const right = b[i]
    if (left === right) continue
    if (typeof left === 'number' && typeof right === 'number') return right - left
    return String(left) < String(right) ? -1 : 1
  }
  return b.length - a.length
}

function valueAt(root: Container, path: Path): unknown {
  return path.reduce<unknown>(
    (value, key) => (typeof value === 'object' && value !== null ? (value as Container)[key] : undefined),
    root
  )
}

function removeAt(root: Container, path: Path): void {
  const parent = valueAt(root, path.slice(0, -1))
  const key = path.at(-1)
  if (key === undefined) return
  if (Array.isArray(parent)) parent.splice(Number(key), 1)
  else delete (parent as Container)[key]
}

/**
 * Parses a JSON object, removing only the parts the schema rejects instead of
 * rejecting everything. An invalid field is removed; when a required field is
 * missing, the object or list item that needs it is removed. Every top-level
 * field must be optional or have a default, or the last parse throws.
 *
 * null counts as absent: `z.coerce.number()` would read it as 0.
 *
 * `dropped` holds schema field names only, never values, so it is safe to log.
 */
export function parseDroppingInvalid<S extends z.ZodType>(
  schema: S,
  body: unknown
): { data: z.output<S>; dropped: string[] } {
  const isObject = typeof body === 'object' && body !== null && !Array.isArray(body)
  const remaining: Container = isObject
    ? JSON.parse(JSON.stringify(body, (_key, value) => (value === null ? undefined : value)))
    : {}
  const dropped = new Set<string>()

  for (;;) {
    const parsed = schema.safeParse(remaining)
    if (parsed.success) return { data: parsed.data, dropped: [...dropped].sort() }

    // Choose every target before removing any. A missing required field has
    // nothing to remove, so its container goes instead.
    const targets = new Map<string, Path>()
    for (const { path } of parsed.error.issues) {
      const target = valueAt(remaining, path) === undefined ? path.slice(0, -1) : path
      if (target.length === 0) throw parsed.error
      targets.set(JSON.stringify(target), target)
    }
    for (const target of [...targets.values()].sort(byRemovalOrder)) {
      removeAt(remaining, target)
      dropped.add(formatPath(target))
    }
  }
}
