-- TIR-2017: idempotent report submission (duplicate report actions).
-- Client-supplied idempotency key; a retried submit replays the original row.
ALTER TABLE "wait_times" ADD COLUMN "client_report_id" TEXT;

CREATE UNIQUE INDEX "wait_times_client_report_id_key" ON "wait_times"("client_report_id");
