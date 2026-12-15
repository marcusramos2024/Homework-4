import { Suspense } from "react";
import { confirmScoreAction, disputeScoreAction, reportScoreAction } from "@/app/_actions/scores";
import { getTeamScores, type TeamGame } from "@/server/scores";
import { ActionForm } from "./ActionForm";
import { Field } from "./Field";
import { MAX_SCORE } from "@/lib/scores/rules";

// A team's published games with their score state (US-5). Loads its own data, so a page
// mounts it as <TeamScores teamId={teamId} />. Who sees what is decided by the score service:
// the team's captains, its players and the league's coordinators can look, and only captains
// get forms. Every form posts to a server action that re-checks the caller on its own.

export function TeamScores({ teamId }: { teamId: string }) {
  return (
    <section aria-labelledby="scores-heading" className="flex flex-col gap-4">
      <h2 id="scores-heading" className="text-lg font-semibold">
        Games and scores
      </h2>
      {/* The session is request data, so it is read inside the boundary. */}
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading games…</p>}>
        <TeamScoresList teamId={teamId} />
      </Suspense>
    </section>
  );
}

async function TeamScoresList({ teamId }: { teamId: string }) {
  const result = await getTeamScores(teamId);
  if (!result.ok) {
    return (
      <p className="text-sm text-zinc-500">
        {result.error.code === "UNAUTHENTICATED"
          ? "Sign in to see this team's games."
          : "Only this team's members and the league's coordinators can see these games."}
      </p>
    );
  }
  const { games } = result.value;
  if (games.length === 0) {
    return <p className="text-sm text-zinc-500">No published games yet.</p>;
  }
  return (
    <ul className="flex flex-col gap-3">
      {games.map((game) => (
        <li
          key={game.gameId}
          className="rounded-lg border border-black/10 p-4 dark:border-white/15"
        >
          <GameCard game={game} />
        </li>
      ))}
    </ul>
  );
}

const scoreLine = (game: TeamGame, score: { homeScore: number; awayScore: number }) =>
  `${game.homeTeam.name} ${score.homeScore} – ${score.awayScore} ${game.awayTeam.name}`;

function GameCard({ game }: { game: TeamGame }) {
  const when = game.date ? `${game.date}${game.start ? ` · ${game.start}` : ""}` : "No time yet";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <p className="font-medium">
          {game.homeTeam.name} vs {game.awayTeam.name}
        </p>
        <p className="text-sm text-zinc-500">
          {when}
          {game.venue ? ` · ${game.venue}` : ""}
        </p>
      </div>
      <ScoreState game={game} />
    </div>
  );
}

function ScoreState({ game }: { game: TeamGame }) {
  const { report } = game;
  const text = "text-sm";

  if (game.finalScore) {
    return (
      <p className={text}>
        <span className="font-medium">Final:</span> {scoreLine(game, game.finalScore)}
        {report?.status === "RESOLVED" && (
          <span className="text-zinc-500"> (decided by the coordinator)</span>
        )}
      </p>
    );
  }
  if (game.status === "CANCELLED") return <p className={`${text} text-zinc-500`}>Cancelled.</p>;

  if (!report) {
    if (game.action === "REPORT") {
      return (
        <ActionForm
          action={reportScoreAction.bind(null, game.gameId)}
          submitLabel="Report score"
          className="flex flex-wrap items-end gap-3"
        >
          <ScoreFields home={game.homeTeam.name} away={game.awayTeam.name} />
        </ActionForm>
      );
    }
    return <p className={`${text} text-zinc-500`}>No score yet.</p>;
  }

  const reported = `${scoreLine(game, report)}, reported by ${report.reportingTeamName}`;
  if (report.status === "DISPUTED") {
    return (
      <div className={text}>
        <p>{reported}.</p>
        <p className="font-medium text-amber-700 dark:text-amber-400">
          Disputed: the coordinator will decide.
        </p>
        {report.note && <p className="text-zinc-500">Dispute note: {report.note}</p>}
      </div>
    );
  }

  // PENDING
  if (game.action === "RESPOND") {
    return (
      <div className={`${text} flex flex-col gap-3`}>
        <p>{reported}. Is this right?</p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <ActionForm action={confirmScoreAction.bind(null, report.id)} submitLabel="Confirm">
            {null}
          </ActionForm>
          <ActionForm
            action={disputeScoreAction.bind(null, report.id)}
            submitLabel="Dispute"
            className="flex flex-1 flex-wrap items-end gap-3"
          >
            <Field
              label="Note (optional, seen by both teams and the coordinator)"
              name="note"
              maxLength={500}
              className="min-w-48 flex-1"
            />
          </ActionForm>
        </div>
      </div>
    );
  }
  const waitingFor =
    report.reportingTeamName === game.homeTeam.name ? game.awayTeam.name : game.homeTeam.name;
  return (
    <p className={text}>
      {reported}. <span className="text-zinc-500">Waiting for {waitingFor} to confirm.</span>
    </p>
  );
}

/** Home and away score inputs, labelled with the team names. Also used to resolve disputes. */
export function ScoreFields({ home, away }: { home: string; away: string }) {
  const props = {
    type: "number",
    inputMode: "numeric",
    min: 0,
    max: MAX_SCORE,
    step: 1,
    required: true,
    className: "w-28",
  } as const;
  return (
    <>
      <Field label={home} name="homeScore" {...props} />
      <Field label={away} name="awayScore" {...props} />
    </>
  );
}
