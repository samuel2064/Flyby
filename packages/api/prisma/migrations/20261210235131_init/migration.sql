-- DropIndex
DROP INDEX "notification_preferences_userId_createdAt_idx";

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_notification_logs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscriptionId" TEXT NOT NULL,
    "airportId" TEXT NOT NULL,
    "checkpointId" TEXT,
    "alertType" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notification_logs_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "notification_subscriptions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_notification_logs" ("airportId", "alertType", "checkpointId", "createdAt", "id", "minutes", "subscriptionId") SELECT "airportId", "alertType", "checkpointId", "createdAt", "id", "minutes", "subscriptionId" FROM "notification_logs";
DROP TABLE "notification_logs";
ALTER TABLE "new_notification_logs" RENAME TO "notification_logs";
CREATE INDEX "notification_logs_subscriptionId_createdAt_idx" ON "notification_logs"("subscriptionId", "createdAt");
CREATE INDEX "notification_logs_airportId_createdAt_idx" ON "notification_logs"("airportId", "createdAt");
CREATE TABLE "new_wait_times" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "checkpoint_id" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "report_type" TEXT NOT NULL DEFAULT 'standard',
    "reported_at" DATETIME NOT NULL,
    "user_id" TEXT,
    "flag_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "wait_times_checkpoint_id_fkey" FOREIGN KEY ("checkpoint_id") REFERENCES "checkpoints" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "wait_times_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_wait_times" ("checkpoint_id", "created_at", "flag_count", "id", "minutes", "report_type", "reported_at", "source", "updated_at", "user_id") SELECT "checkpoint_id", "created_at", "flag_count", "id", "minutes", "report_type", "reported_at", "source", "updated_at", "user_id" FROM "wait_times";
DROP TABLE "wait_times";
ALTER TABLE "new_wait_times" RENAME TO "wait_times";
CREATE INDEX "wait_times_checkpoint_id_reported_at_idx" ON "wait_times"("checkpoint_id", "reported_at");
CREATE INDEX "wait_times_user_id_idx" ON "wait_times"("user_id");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "notification_subscriptions_id_createdAt_idx" ON "notification_subscriptions"("id", "createdAt");

-- CreateIndex
CREATE INDEX "notification_subscriptions_airportId_createdAt_idx" ON "notification_subscriptions"("airportId", "createdAt");
