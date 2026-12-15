import { Suspense } from "react";
import {
  approveProposalAction,
  cancelGameAction,
  closeVenueAction,
  rejectProposalAction,
} from "@/app/_actions/reschedule";
import {
  getRescheduleBoard,
  type BoardGame,
  type OpenProposal,
  type RescheduleBoard,
  type SlotLabel,
} from "@/server/reschedule";
import { ActionForm } from "./ActionForm";
import { Field, inputClass } from "./Field";

// Cancel games, close a venue for a day, and approve or reject the proposed new times
// (US-4). Loads its own data; the reschedule service returns it only to coordinators of
// this league, and every action checks the role again. Proposals never reach public pages.

export function Reschedules({ leagueId }: { leagueId: string }) {
  return (
    <section aria-labelledby="reschedule-heading" className="flex flex-col gap-6">
      <h2 id="reschedule-heading" className="text-lg font-semibold">
        Cancellations and reschedules
      </h2>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading games…</p>}>
        <Board leagueId={leagueId} />
      </Suspense>
    </section>
  );
}

const card = "rounded-lg border border-black/10 p-4 text-sm dark:border-white/15";

function when(slot: SlotLabel | null): string {
  return slot ? `${slot.date} · ${slot.start} · ${slot.venue}` : "No time";
}

async function Board({ leagueId }: { leagueId: string }) {
  const result = await getRescheduleBoard(leagueId);
  if (!result.ok) return null;
  const board = result.value;
  return (
    <>
      <Proposals proposals={board.proposals} />
      <CloseVenue venues={board.venues} />
      <Games games={board.games} />
    </>
  );
}

function Proposals({ proposals }: { proposals: OpenProposal[] }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-medium">Proposed new times</h3>
      {proposals.length === 0 ? (
        <p className="text-sm text-zinc-500">Nothing waiting for approval.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {proposals.map((proposal) => (
            <li
              key={proposal.proposalId}
              className={`${card} flex flex-col gap-3 border-amber-300 dark:border-amber-800`}
            >
              <div className="flex flex-col gap-1">
                <p className="font-medium">
                  {proposal.homeTeam} vs {proposal.awayTeam}
                  <span className="font-normal text-zinc-500"> · {proposal.division}</span>
                </p>
                <p>
                  <span className="text-zinc-500 line-through">{when(proposal.from)}</span>
                  <span aria-hidden> → </span>
                  <span className="sr-only"> moves to </span>
                  <span className="font-medium">{when(proposal.to)}</span>
                </p>
                {proposal.reason && <p className="text-zinc-500">Reason: {proposal.reason}</p>}
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <ActionForm
                  action={approveProposalAction.bind(null, proposal.proposalId)}
                  submitLabel="Approve"
                >
                  {null}
                </ActionForm>
                <ActionForm
                  action={rejectProposalAction.bind(null, proposal.proposalId)}
                  submitLabel="Reject"
                >
                  {null}
                </ActionForm>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CloseVenue({ venues }: { venues: RescheduleBoard["venues"] }) {
  if (venues.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-medium">Close a venue for a day</h3>
      <ActionForm
        action={closeVenueAction}
        submitLabel="Close venue"
        className={`${card} grid gap-3 sm:grid-cols-3`}
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Venue</span>
          <select name="venueId" required className={inputClass}>
            {venues.map((venue) => (
              <option key={venue.id} value={venue.id}>
                {venue.name}
              </option>
            ))}
          </select>
        </label>
        <Field label="Date" name="date" type="date" required />
        <Field label="Reason (optional)" name="reason" maxLength={500} />
      </ActionForm>
    </div>
  );
}

function Games({ games }: { games: BoardGame[] }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-medium">Games</h3>
      {games.length === 0 ? (
        <p className="text-sm text-zinc-500">No published games.</p>
      ) : (
        <ul className="divide-y divide-black/10 rounded-lg border border-black/10 dark:divide-white/15 dark:border-white/15">
          {games.map((game) => (
            <li key={game.gameId} className="flex flex-col gap-2 px-4 py-3 text-sm">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <span className="font-medium">
                  {game.homeTeam} <span className="text-zinc-500">vs</span> {game.awayTeam}
                  {game.status !== "SCHEDULED" && (
                    <span
                      className={`ml-2 text-xs font-normal ${game.status === "CANCELLED" ? "text-red-600" : "text-zinc-500"}`}
                    >
                      {game.status === "CANCELLED" ? "Cancelled" : "Completed"}
                    </span>
                  )}
                </span>
                <span className="text-zinc-600 dark:text-zinc-400">{when(game.slot)}</span>
              </div>
              {game.cancellable && (
                <details>
                  <summary className="cursor-pointer text-zinc-600 dark:text-zinc-400">
                    Cancel this game…
                  </summary>
                  <ActionForm
                    action={cancelGameAction.bind(null, game.gameId)}
                    submitLabel="Cancel game"
                    className="mt-2 flex flex-wrap items-end gap-3"
                  >
                    <Field
                      label="Reason (optional)"
                      name="reason"
                      maxLength={500}
                      className="min-w-48 flex-1"
                    />
                  </ActionForm>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
