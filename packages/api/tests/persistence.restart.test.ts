import { PrismaClient } from "@prisma/client";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = resolve(apiDir, "../..");
const prismaCli = resolve(repoDir, "node_modules/prisma/build/index.js");
const tsxCli = resolve(repoDir, "node_modules/tsx/dist/cli.mjs");
const serverEntry = resolve(apiDir, "src/server.ts");
const schemaPath = resolve(apiDir, "prisma/schema.prisma");

let tempDir = "";
let databaseUrl = "";
let activeProcess: ChildProcess | undefined;
let apiOutput = "";

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Unable to allocate a local API port"));
        return;
      }
      const allocatedPort = address.port;
      server.close((error) => {
        if (error) reject(error);
        else resolvePort(allocatedPort);
      });
    });
  });
}

function startApi(port: number): ChildProcess {
  const child = spawn(process.execPath, [tsxCli, serverEntry], {
    cwd: apiDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      PORT: String(port),
      MOCK_REDIS: "1",
      REPORT_IP_RATE_LIMIT: "100000",
      FLYBY_AUTO_NOTIFICATIONS: "false",
      NODE_ENV: "test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk) => {
    apiOutput += chunk.toString();
  });
  child.stderr?.on("data", (chunk) => {
    apiOutput += chunk.toString();
  });
  activeProcess = child;
  return child;
}

async function waitForApi(child: ChildProcess, baseUrl: string): Promise<void> {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`API process exited before readiness:\n${apiOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
      continue;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`API process did not become ready:\n${apiOutput}`);
}

async function stopApi(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolveExit) => {
    child.once("exit", () => resolveExit());
  });
  child.kill("SIGTERM");
  const forceKill = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }, 5000);
  await exited;
  clearTimeout(forceKill);
  if (activeProcess === child) activeProcess = undefined;
}

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "flyby-persistence-"));
  const databasePath = join(tempDir, "restart.db");
  databaseUrl = `file:${databasePath.replaceAll("\\", "/")}`;

  execFileSync(
    process.execPath,
    [prismaCli, "db", "push", "--skip-generate", "--schema", schemaPath],
    {
      cwd: apiDir,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "pipe",
    },
  );

  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const airport = await client.airport.create({
    data: {
      code: "TST",
      name: "Persistence Test Airport",
      city: "Test City",
      state: "TS",
      country: "US",
      timezone: "America/New_York",
    },
  });
  await client.checkpoint.create({
    data: {
      airportId: airport.id,
      code: "main",
      name: "Main",
    },
  });
  await client.$disconnect();
}, 60000);

afterAll(async () => {
  if (activeProcess) await stopApi(activeProcess);
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

describe("wait-time report persistence", () => {
  it("keeps a submitted report queryable after the API process restarts", async () => {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const firstProcess = startApi(port);
    await waitForApi(firstProcess, baseUrl);

    const checkpointsResponse = await fetch(`${baseUrl}/api/checkpoints`);
    expect(checkpointsResponse.status).toBe(200);
    const checkpointsBody = (await checkpointsResponse.json()) as {
      data: Array<{ id: string }>;
    };
    expect(checkpointsBody.data.length).toBeGreaterThan(0);

    const reportResponse = await fetch(
      `${baseUrl}/api/checkpoints/${checkpointsBody.data[0].id}/wait-times`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Session-Id": "tir-2367-restart",
        },
        body: JSON.stringify({
          minutes: 27,
          source: "crowd",
          reportedAt: new Date().toISOString(),
        }),
      },
    );
    expect(reportResponse.status).toBe(201);
    const reportBody = (await reportResponse.json()) as { data: { id: string } };
    expect(reportBody.data.id).toBeTruthy();

    await stopApi(firstProcess);
    expect(firstProcess.exitCode !== null || firstProcess.signalCode !== null).toBe(true);

    const restartedProcess = startApi(port);
    await waitForApi(restartedProcess, baseUrl);
    expect(restartedProcess.pid).not.toBe(firstProcess.pid);

    const waitTimesResponse = await fetch(`${baseUrl}/api/wait-times`);
    expect(waitTimesResponse.status).toBe(200);
    const waitTimes = (await waitTimesResponse.json()) as Array<{
      id: string;
      waitMinutes: number;
    }>;
    const persistedReport = waitTimes.find((report) => report.id === reportBody.data.id);
    expect(persistedReport).toBeDefined();
    expect(persistedReport?.waitMinutes).toBe(27);
  }, 60000);
});
