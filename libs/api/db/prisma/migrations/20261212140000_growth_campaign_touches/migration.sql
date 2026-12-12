-- CreateTable
CREATE TABLE "growth_campaign_touches" (
    "visitorId" UUID NOT NULL,
    "day" VARCHAR(10) NOT NULL,
    "source" VARCHAR(200) NOT NULL,
    "medium" VARCHAR(200) NOT NULL,
    "campaign" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "growth_campaign_touches_pkey" PRIMARY KEY ("visitorId", "day", "source", "medium", "campaign")
);

-- CreateIndex
CREATE INDEX "growth_campaign_touches_day_source_medium_campaign_idx" ON "growth_campaign_touches"("day", "source", "medium", "campaign");
