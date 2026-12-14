import supertest from "supertest";

/**
 * Supertest wrapper that identifies the traveler on write requests.
 *
 * The report write path is rate-limited (TIR-391): one accepted report per
 * traveler per 30s, plus a per-IP ceiling. The identity is client-asserted,
 * so an anonymous caller shares one window with every other anonymous caller
 * from the same address - exactly like the deployed tree, where an anonymous
 * report is keyed by IP.
 *
 * A test suite runs from one address, so its write requests would otherwise
 * collide with each other. Every write request therefore carries its own
 * X-Session-Id, which is what a real client does (the PWA and the QA corpus
 * identify themselves). Read requests are left untouched.
 */

let counter = 0;

const WRITE_METHODS = new Set(["post", "put", "patch", "delete"]);

export function request(app: unknown): ReturnType<typeof supertest> {
  const base = supertest(app) as unknown as Record<string, unknown>;
  return new Proxy(base, {
    get(target, prop) {
      const value = target[prop as string];
      if (typeof value !== "function" || !WRITE_METHODS.has(String(prop))) return value;
      return (...args: unknown[]) => {
        const test = (value as (...a: unknown[]) => { set: (k: string, v: string) => unknown }).apply(
          target,
          args,
        );
        counter += 1;
        return test.set("X-Session-Id", `suite-traveler-${counter}`);
      };
    },
  }) as unknown as ReturnType<typeof supertest>;
}

export default request;
