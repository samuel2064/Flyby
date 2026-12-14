export type RedisMode = "redis" | "in-memory" | "mock";

/**
 * How wait-time updates travel right now.
 *
 * - `redis`: a broker is configured and reachable; updates are shared across
 *   instances.
 * - `in-memory`: no REDIS_URL is set, so updates stay inside the process.
 *   This is the legacy production behaviour and the $0/month option.
 * - `mock`: the mock broker is on (tests and local development).
 *
 * The helper lives in its own module so both the redis client and the health
 * handler can use it without importing the client module: the health handler
 * is imported by tests that replace the redis module with a test double.
 */
export function resolveRedisMode(hasClient: boolean): RedisMode {
  if (process.env.MOCK_REDIS === "1") {
    return "mock";
  }
  return hasClient ? "redis" : "in-memory";
}
