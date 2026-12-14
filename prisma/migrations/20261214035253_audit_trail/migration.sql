-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "grantedAt" TIMESTAMP(3),
ADD COLUMN     "grantedById" TEXT;

-- AlterTable
ALTER TABLE "ScoreReport" ADD COLUMN     "disputedAt" TIMESTAMP(3),
ADD COLUMN     "disputedById" TEXT;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreReport" ADD CONSTRAINT "ScoreReport_disputedById_fkey" FOREIGN KEY ("disputedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
