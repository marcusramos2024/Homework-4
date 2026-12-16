import { addMemberAction, removeMemberAction } from "@/app/_actions/members";
import { members } from "@/server/members";
import { ActionForm } from "./ActionForm";
import { Field, inputClass } from "./Field";

type Props = { leagueId: string; teams: { id: string; name: string }[] };

const roleLabel = { CAPTAIN: "Captain", PLAYER: "Player" } as const;

/**
 * Each team's captains and players on the manage page (#37), with forms to add one by email
 * or remove one. Stays editable after publishing. The service checks the coordinator role for
 * the list and again for every change.
 */
export async function TeamMembers({ leagueId, teams }: Props) {
  const result = await members.listMembers(leagueId);
  if (!result.ok) return null;

  return (
    <section aria-labelledby="members-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="members-heading" className="text-lg font-semibold">
          Captains and players
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Add people by the email they sign in with. They need to have signed in to Fixture at least
          once. You can change rosters after the schedule is published.
        </p>
      </div>
      {teams.length === 0 && <p className="text-sm text-zinc-500">Add a team first.</p>}
      {teams.map((team) => {
        const roster = result.value.filter((member) => member.teamId === team.id);
        return (
          <div
            key={team.id}
            role="group"
            aria-labelledby={`members-${team.id}`}
            className="flex flex-col gap-3 rounded-lg border border-black/10 p-4 dark:border-white/15"
          >
            <h3 id={`members-${team.id}`} className="font-medium">
              {team.name} roster
            </h3>
            {roster.length === 0 ? (
              <p className="text-sm text-zinc-500">Nobody yet. Add a captain to report scores.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {roster.map((member) => (
                  <li key={member.id} className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="min-w-0 flex-1 break-all">
                      {member.email ?? "No email on file"}
                    </span>
                    <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium dark:bg-zinc-800">
                      {roleLabel[member.role]}
                    </span>
                    <ActionForm
                      action={removeMemberAction.bind(null, member.id)}
                      submitLabel="Remove"
                    >
                      <span className="sr-only">
                        {member.email ?? "this member"} from {team.name}
                      </span>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
            <ActionForm
              action={addMemberAction.bind(null, team.id)}
              submitLabel="Add member"
              resetOnSuccess
            >
              <Field
                label="Email"
                name="email"
                type="email"
                placeholder="name@school.edu"
                autoComplete="off"
                required
                maxLength={254}
                className="min-w-48 flex-1"
              />
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Role</span>
                <select name="role" defaultValue="PLAYER" className={inputClass}>
                  <option value="PLAYER">Player</option>
                  <option value="CAPTAIN">Captain</option>
                </select>
              </label>
            </ActionForm>
          </div>
        );
      })}
    </section>
  );
}
