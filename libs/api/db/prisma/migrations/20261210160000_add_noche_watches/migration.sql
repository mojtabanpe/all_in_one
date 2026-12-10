-- CreateTable
CREATE TABLE "noche_watches" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "domain" VARCHAR(16) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "queryJson" JSONB NOT NULL,
    "notifyOnChange" BOOLEAN NOT NULL DEFAULT false,
    "targetPriceToman" INTEGER,
    "refreshIntervalHours" INTEGER NOT NULL DEFAULT 4,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "lowestPriceToman" INTEGER,
    "previousLowestPriceToman" INTEGER,
    "resultCount" INTEGER NOT NULL DEFAULT 0,
    "previousResultCount" INTEGER,
    "topItemsJson" JSONB,
    "lastStatus" VARCHAR(16) NOT NULL DEFAULT 'idle',
    "lastError" VARCHAR(240),
    "lastCheckedAt" TIMESTAMP(3),
    "lastNotifiedAt" TIMESTAMP(3),
    "lastNotifiedPriceToman" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "noche_watches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "noche_watches_userId_createdAt_idx" ON "noche_watches"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "noche_watches_paused_lastCheckedAt_idx" ON "noche_watches"("paused", "lastCheckedAt");

-- AddForeignKey
ALTER TABLE "noche_watches" ADD CONSTRAINT "noche_watches_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
