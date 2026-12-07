-- AlterTable
ALTER TABLE "sms_notices" ADD COLUMN     "providerMessageId" VARCHAR(64),
ADD COLUMN     "deliveryStatus" VARCHAR(16),
ADD COLUMN     "deliveryCheckedAt" TIMESTAMP(3),
ADD COLUMN     "deliveredAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "sms_notices_deliveryStatus_createdAt_idx" ON "sms_notices"("deliveryStatus", "createdAt");
