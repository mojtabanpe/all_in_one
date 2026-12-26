ALTER TABLE "progress_notification_settings"
ADD COLUMN "comeback" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "comeback_activity" (
    "userId" UUID NOT NULL,
    "lastDay" VARCHAR(10) NOT NULL,
    "established" BOOLEAN NOT NULL DEFAULT false,
    "language" VARCHAR(2) NOT NULL,
    "telegramSpell" VARCHAR(10),
    "pushSpell" VARCHAR(10),
    "localTicket" UUID,
    "localSessionVersion" INTEGER,
    CONSTRAINT "comeback_activity_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "comeback_activity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "comeback_activity_localTicket_key" ON "comeback_activity"("localTicket");
CREATE INDEX "comeback_activity_established_lastDay_userId_idx" ON "comeback_activity"("established", "lastDay", "userId");
