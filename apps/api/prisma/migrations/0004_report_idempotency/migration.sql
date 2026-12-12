-- TIR-2017: idempotent report submission. Client-supplied key replays the
-- original report instead of creating a duplicate row.
ALTER TABLE "WaitTimeReport" ADD COLUMN "clientReportId" TEXT;

CREATE UNIQUE INDEX "WaitTimeReport_clientReportId_key" ON "WaitTimeReport"("clientReportId");
