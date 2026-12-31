/**
 * Safely extracts a single Express 5 route parameter string.
 * Array values (parameter smuggling / duplicate keys) fail closed to an empty string.
 */
export function routeParam(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}
