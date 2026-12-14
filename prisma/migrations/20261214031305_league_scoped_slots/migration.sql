-- DropForeignKey
ALTER TABLE "Game" DROP CONSTRAINT "Game_timeSlotId_fkey";

-- DropForeignKey
ALTER TABLE "RescheduleProposal" DROP CONSTRAINT "RescheduleProposal_fromSlotId_fkey";

-- DropForeignKey
ALTER TABLE "RescheduleProposal" DROP CONSTRAINT "RescheduleProposal_gameId_fkey";

-- DropForeignKey
ALTER TABLE "RescheduleProposal" DROP CONSTRAINT "RescheduleProposal_toSlotId_fkey";

-- DropForeignKey
ALTER TABLE "ScoreReport" DROP CONSTRAINT "ScoreReport_gameId_fkey";

-- DropForeignKey
ALTER TABLE "ScoreReport" DROP CONSTRAINT "ScoreReport_reportingTeamId_fkey";

-- DropForeignKey
ALTER TABLE "TimeSlot" DROP CONSTRAINT "TimeSlot_venueId_fkey";

-- DropIndex
DROP INDEX "Game_timeSlotId_key";

-- AlterTable
ALTER TABLE "RescheduleProposal" ADD COLUMN     "leagueId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "ScoreReport" ADD COLUMN     "leagueId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "TimeSlot" ADD COLUMN     "leagueId" TEXT NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Game_id_leagueId_key" ON "Game"("id", "leagueId");

-- CreateIndex
CREATE UNIQUE INDEX "Game_timeSlotId_leagueId_key" ON "Game"("timeSlotId", "leagueId");

-- CreateIndex
CREATE UNIQUE INDEX "TimeSlot_id_leagueId_key" ON "TimeSlot"("id", "leagueId");

-- CreateIndex
CREATE UNIQUE INDEX "Venue_id_leagueId_key" ON "Venue"("id", "leagueId");

-- AddForeignKey
ALTER TABLE "TimeSlot" ADD CONSTRAINT "TimeSlot_venueId_leagueId_fkey" FOREIGN KEY ("venueId", "leagueId") REFERENCES "Venue"("id", "leagueId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Game" ADD CONSTRAINT "Game_timeSlotId_leagueId_fkey" FOREIGN KEY ("timeSlotId", "leagueId") REFERENCES "TimeSlot"("id", "leagueId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreReport" ADD CONSTRAINT "ScoreReport_gameId_leagueId_fkey" FOREIGN KEY ("gameId", "leagueId") REFERENCES "Game"("id", "leagueId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreReport" ADD CONSTRAINT "ScoreReport_reportingTeamId_leagueId_fkey" FOREIGN KEY ("reportingTeamId", "leagueId") REFERENCES "Team"("id", "leagueId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RescheduleProposal" ADD CONSTRAINT "RescheduleProposal_gameId_leagueId_fkey" FOREIGN KEY ("gameId", "leagueId") REFERENCES "Game"("id", "leagueId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RescheduleProposal" ADD CONSTRAINT "RescheduleProposal_fromSlotId_leagueId_fkey" FOREIGN KEY ("fromSlotId", "leagueId") REFERENCES "TimeSlot"("id", "leagueId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RescheduleProposal" ADD CONSTRAINT "RescheduleProposal_toSlotId_leagueId_fkey" FOREIGN KEY ("toSlotId", "leagueId") REFERENCES "TimeSlot"("id", "leagueId") ON DELETE CASCADE ON UPDATE CASCADE;

