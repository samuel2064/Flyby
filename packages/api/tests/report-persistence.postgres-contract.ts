import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../src/app";
import { prisma } from "../src/prisma";
import { PrismaClient } from "@prisma/client";

const airportCode = "TST";
const checkpointName = "Main";
let checkpointId = "";

beforeAll(async () => {
  const airport = await prisma.airport.upsert({
    where: { code: airportCode },
    update: {},
    create: {
      code: airportCode,
      name: "Persistence Test Airport",
      city: "Test City",
      state: "TS",
      country: "US",
      timezone: "America/New_York",
    },
  });
  const checkpoint = await prisma.checkpoint.upsert({
    where: { airportId_code: { airportId: airport.id, code: "main" } },
    update: {},
    create: {
      airportId: airport.id,
      code: "main",
      name: checkpointName,
    },
  });
  checkpointId = checkpoint.id;
}, 60000);

afterAll(async () => {
  const client = new PrismaClient();
  await client.waitTime.deleteMany({ where: { checkpointId } });
  await client.checkpoint.deleteMany({ where: { id: checkpointId } });
  await client.airport.deleteMany({ where: { code: airportCode } });
  await client.$disconnect();
  await prisma.$disconnect();
}, 30000);

describe("report persistence on Postgres", () => {
  it("keeps a committed report queryable after the connection pool is recycled", async () => {
    const createResponse = await request(app)
      .post("/api/wait-times")
      .set("X-Session-Id", "tir-2367-postgres")
      .send({
        airport: airportCode,
        checkpoint: checkpointName,
        waitMinutes: 31,
        clientReportId: `tir2367-postgres-${randomUUID()}`,
      });

    expect(createResponse.status).toBe(201);
    expect(createResponse.body.id).toBeTruthy();

    await prisma.$disconnect();
    const reconnectedClient = new PrismaClient();
    const persistedReport = await reconnectedClient.waitTime.findUnique({
      where: { id: createResponse.body.id },
    });
    await reconnectedClient.$disconnect();

    expect(persistedReport).not.toBeNull();
    expect(persistedReport?.minutes).toBe(31);

    const readResponse = await request(app).get("/api/wait-times");
    expect(readResponse.status).toBe(200);
    expect(readResponse.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: createResponse.body.id,
          waitMinutes: 31,
        }),
      ]),
    );
  }, 60000);
});
