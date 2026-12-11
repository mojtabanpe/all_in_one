-- CreateTable
CREATE TABLE "noche_searches" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "domain" VARCHAR(16) NOT NULL,
    "key" VARCHAR(200) NOT NULL,
    "queryJson" JSONB NOT NULL,
    "resultCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "noche_searches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "noche_searches_userId_createdAt_idx" ON "noche_searches"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "noche_searches" ADD CONSTRAINT "noche_searches_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
