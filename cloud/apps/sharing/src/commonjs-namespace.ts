export function unwrapCommonjsNamespace<T extends object>(namespace: T & { default?: T }): T {
  return namespace.default ?? namespace
}
