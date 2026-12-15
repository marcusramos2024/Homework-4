import { Suspense } from "react";
import { setRsvpAction } from "@/app/_actions/rsvp";
import { getTeamRsvps, type GameRsvps, type ScheduleGame, type TeamSchedule } from "@/server/rsvps";
import { ActionForm } from "./ActionForm";

// A team's upcoming games with RSVPs (US-6). The page passes the schedule it already loaded
// (which checked that the caller captains or plays on the team); this component loads the
// team's RSVPs itself, and the RSVP service checks the caller again. Only the captain's read
// carries the yes count, so a player never gets it. Every button posts to a server action that
// re-checks the caller on its own.

const answerText = { YES: "Yes", NO: "No", MAYBE: "Maybe" } as const;

export function TeamRsvps({ schedule }: { schedule: TeamSchedule }) {
  return (
    <section aria-labelledby="upcoming-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="upcoming-heading" className="text-lg font-semibold">
          Upcoming games
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Let your captain know if you&apos;re coming. You can change your answer until the game
          starts. Only your team sees these answers.
        </p>
      </div>
      {schedule.games.length === 0 ? (
        <p className="rounded-lg border border-dashed border-black/15 p-4 text-sm text-zinc-600 dark:border-white/20 dark:text-zinc-400">
          No upcoming games on the published schedule.
        </p>
      ) : (
        /* The session is request data, so the RSVPs are read inside the boundary. */
        <Suspense fallback={<p className="text-sm text-zinc-500">Loading RSVPs…</p>}>
          <UpcomingGames schedule={schedule} />
        </Suspense>
      )}
    </section>
  );
}

async function UpcomingGames({ schedule }: { schedule: TeamSchedule }) {
  const result = await getTeamRsvps(schedule.team.id);
  const rsvps = new Map<string, GameRsvps>(
    result.ok ? result.value.games.map((game) => [game.gameId, game]) : [],
  );
  return (
    <ul className="flex flex-col gap-3">
      {schedule.games.map((game) => (
        <li
          key={game.gameId}
          className="flex flex-col gap-3 rounded-lg border border-black/10 p-4 dark:border-white/15"
        >
          <GameHeader game={game} />
          <MyAnswer game={game} />
          <TeamAnswers rsvps={rsvps.get(game.gameId)} />
        </li>
      ))}
    </ul>
  );
}

function GameHeader({ game }: { game: ScheduleGame }) {
  const when = game.date ? `${game.date}${game.start ? ` · ${game.start}` : ""}` : "No time yet";
  const opponent = game.side === "HOME" ? game.awayTeam.name : game.homeTeam.name;
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
      <p className="font-medium">
        {game.side === "HOME" ? "vs" : "at"} {opponent}
        {game.status === "CANCELLED" && (
          <span className="ml-2 text-sm font-normal text-zinc-500">Cancelled</span>
        )}
      </p>
      <p className="text-sm text-zinc-500">
        {when}
        {game.venue ? ` · ${game.venue}` : ""}
      </p>
    </div>
  );
}

function MyAnswer({ game }: { game: ScheduleGame }) {
  const answer = game.myResponse ? answerText[game.myResponse] : "not answered yet";
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p>
        Your answer: <span className="font-medium">{answer}</span>
      </p>
      {game.rsvpOpen ? (
        <div className="flex flex-wrap gap-3">
          <ActionForm
            action={setRsvpAction.bind(null, game.gameId, "YES")}
            submitLabel="Yes, I'm in"
          >
            {null}
          </ActionForm>
          <ActionForm
            action={setRsvpAction.bind(null, game.gameId, "NO")}
            submitLabel="No, I'm out"
          >
            {null}
          </ActionForm>
        </div>
      ) : (
        <p className="text-zinc-500">RSVPs are closed for this game.</p>
      )}
    </div>
  );
}

function TeamAnswers({ rsvps }: { rsvps: GameRsvps | undefined }) {
  if (!rsvps) return null;
  const { turnout, responses } = rsvps;
  return (
    <div className="flex flex-col gap-2 border-t border-black/10 pt-3 text-sm dark:border-white/15">
      {turnout &&
        (turnout.belowMinimum ? (
          <p
            role="status"
            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
          >
            <span className="font-medium">
              {turnout.yes} of {turnout.minimum} needed.
            </span>{" "}
            Below the minimum roster size: the team may have to forfeit.
          </p>
        ) : (
          <p className="text-emerald-700 dark:text-emerald-400">
            <span className="font-medium">
              {turnout.yes} of {turnout.minimum} needed.
            </span>{" "}
            Enough players so far.
          </p>
        ))}
      {responses.length === 0 ? (
        <p className="text-zinc-500">No one on the team has answered yet.</p>
      ) : (
        <ul className="flex flex-wrap gap-2" aria-label="Team answers">
          {responses.map((rsvp, index) => (
            <li
              key={`${rsvp.name}-${index}`}
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                rsvp.response === "YES"
                  ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100"
                  : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
              }`}
            >
              {rsvp.mine ? "You" : rsvp.name}: {answerText[rsvp.response]}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
