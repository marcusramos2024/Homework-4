import { db } from "./db";
import { createPublicRead } from "./publicReadService";

/** Public, unauthenticated reads. Only published, non-personal data (ADR-4). */
export const { getPublishedSchedule } = createPublicRead(db);

export type { PublicGame, PublicSchedule } from "./publicReadService";
