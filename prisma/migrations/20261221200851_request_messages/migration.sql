-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'MESSAGE_CREATED';

-- CreateTable
CREATE TABLE "HelpRequestMessage" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HelpRequestMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HelpRequestMessage_requestId_createdAt_idx" ON "HelpRequestMessage"("requestId", "createdAt");

-- AddForeignKey
ALTER TABLE "HelpRequestMessage" ADD CONSTRAINT "HelpRequestMessage_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "HelpRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HelpRequestMessage" ADD CONSTRAINT "HelpRequestMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
