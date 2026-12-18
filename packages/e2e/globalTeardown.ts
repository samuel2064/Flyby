import { e2eDbPath, removeDbFiles } from "./e2eDb";

export default async function globalTeardown(): Promise<void> {
  // Playwright tears the webServer plugin down after this hook, so the API
  // server may still hold the SQLite file open - on Windows an open file
  // cannot be deleted. The removal is therefore best effort here and repeated
  // once more when the runner exits, by which time the server is gone.
  removeDbFiles(e2eDbPath);

  process.once("exit", () => {
    removeDbFiles(e2eDbPath);
  });
}
