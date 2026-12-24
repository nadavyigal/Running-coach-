import type { z } from 'zod'

type Path = PropertyKey[]
type Container = Record<PropertyKey, unknown>

const formatPath = (path: Path) =>
  path.reduce<string>(
    (text, key) => (typeof key === 'number' ? `${text}[]` : text ? `${text}.${String(key)}` : String(key)),
    ''
  )

function valueAt(root: Container, path: Path): unknown {
  return path.reduce<unknown>(
    (value, key) => (typeof value === 'object' && value !== null ? (value as Container)[key] : undefined),
    root
  )
}

// One pass per container: splicing items out one by one is quadratic.
function removeKeys(container: Container, keys: Set<PropertyKey>): void {
  if (Array.isArray(container)) {
    let kept = 0
    container.forEach((item, index) => {
      if (!keys.has(index)) container[kept++] = item
    })
    container.length = kept
  } else {
    for (const key of keys) delete container[key]
  }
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

    // Find every container before removing anything, so indexes stay correct.
    // A missing required field has nothing to remove, so its container goes instead.
    const removals = new Map<Container, Set<PropertyKey>>()
    for (const { path } of parsed.error.issues) {
      const target = valueAt(remaining, path) === undefined ? path.slice(0, -1) : path
      const key = target.at(-1)
      if (key === undefined) throw parsed.error
      const container = valueAt(remaining, target.slice(0, -1)) as Container
      const keys = removals.get(container) ?? new Set<PropertyKey>()
      removals.set(container, keys.add(key))
      dropped.add(formatPath(target))
    }
    for (const [container, keys] of removals) removeKeys(container, keys)
  }
}
