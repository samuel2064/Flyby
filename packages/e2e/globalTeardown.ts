import { existsSync, rmSync } from "fs";
import { e2eDbPath } from "./e2eDb";

export default async function globalTeardown(): Promise<void> {
  if (existsSync(e2eDbPath)) rmSync(e2eDbPath, { force: true });
}
