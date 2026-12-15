import { Suspense } from "react";
import { resolveDisputeAction } from "@/app/_actions/scores";
import { listOpenDisputes, type OpenDispute } from "@/server/scores";
import { ActionForm } from "./ActionForm";
import { ScoreFields } from "./TeamScores";

// Disputed scores waiting for the coordinator (US-5). Loads its own data; the score service
// returns them only to coordinators of this league, and the resolve action checks again.

export function Disputes({ leagueId }: { leagueId: string }) {
  return (
    <section aria-labelledby="disputes-heading" className="flex flex-col gap-4">
      <h2 id="disputes-heading" className="text-lg font-semibold">
        Score disputes
      </h2>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading disputes…</p>}>
        <DisputeList leagueId={leagueId} />
      </Suspense>
    </section>
  );
}

async function DisputeList({ leagueId }: { leagueId: string }) {
  const result = await listOpenDisputes(leagueId);
  if (!result.ok) return null;
  if (result.value.length === 0) {
    return <p className="text-sm text-zinc-500">No disputed scores.</p>;
  }
  return (
    <ul className="flex flex-col gap-3">
      {result.value.map((dispute) => (
        <li
          key={dispute.reportId}
          className="flex flex-col gap-3 rounded-lg border border-amber-300 p-4 text-sm dark:border-amber-800"
        >
          <DisputeDetails dispute={dispute} />
          <ActionForm
            action={resolveDisputeAction.bind(null, dispute.reportId)}
            submitLabel="Set final score"
          >
            <ScoreFields home={dispute.homeTeam} away={dispute.awayTeam} />
          </ActionForm>
        </li>
      ))}
    </ul>
  );
}

function DisputeDetails({ dispute }: { dispute: OpenDispute }) {
  const when = dispute.date ? `${dispute.date}${dispute.start ? ` · ${dispute.start}` : ""}` : "";
  return (
    <div className="flex flex-col gap-1">
      <p className="font-medium">
        {dispute.homeTeam} vs {dispute.awayTeam}
        {when && <span className="font-normal text-zinc-500"> · {when}</span>}
      </p>
      <p>
        {dispute.reportingTeam} reported {dispute.homeTeam} {dispute.reported.homeScore} –{" "}
        {dispute.reported.awayScore} {dispute.awayTeam}.
      </p>
      <p>
        {dispute.disputingTeam} disputed it
        {dispute.disputedBy ? ` (${dispute.disputedBy})` : ""}
        {dispute.disputedAt
          ? ` on ${dispute.disputedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`
          : ""}
        {dispute.note ? `: “${dispute.note}”` : " without a note."}
      </p>
    </div>
  );
}
