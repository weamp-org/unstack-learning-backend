-- AlterTable
ALTER TABLE "HelpRequest" ADD COLUMN     "level" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "school" TEXT;

-- CreateTable
CREATE TABLE "SubjectWish" (
    "id" TEXT NOT NULL,
    "learnerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubjectWish_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SubjectWish_normalizedName_idx" ON "SubjectWish"("normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "SubjectWish_learnerId_normalizedName_key" ON "SubjectWish"("learnerId", "normalizedName");

-- AddForeignKey
ALTER TABLE "SubjectWish" ADD CONSTRAINT "SubjectWish_learnerId_fkey" FOREIGN KEY ("learnerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
