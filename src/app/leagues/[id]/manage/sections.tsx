import type { ReactNode } from "react";
import { ActionForm } from "@/components/ActionForm";
import { Field } from "@/components/Field";
import type { ManagedLeague } from "@/server/leagues";
import {
  addDivisionAction,
  addTeamAction,
  addTimeSlotAction,
  addVenueAction,
  renameDivisionAction,
  renameTeamAction,
  renameVenueAction,
  updateLeagueAction,
  updateTimeSlotAction,
} from "../../actions";

// Sections of the coordinator's manage page. Every form posts to a server action that
// re-checks the coordinator role against the row being changed; IDs bound here are just
// targets, never trusted for authorization.
// Once the schedule is published the service refuses every setup edit (LEAGUE_PUBLISHED), so
// the forms are shown disabled and the "add" forms are hidden. That is only a convenience.

type Props = { league: ManagedLeague };

function Section({
  id,
  title,
  locked,
  children,
}: {
  id: string;
  title: string;
  locked: boolean;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {/* A disabled fieldset disables every input and button inside it, nested forms included. */}
      <fieldset disabled={locked} className="contents">
        {children}
      </fieldset>
    </section>
  );
}

const card = "rounded-lg border border-black/10 p-4 dark:border-white/15";

export function LeagueDetailsSection({ league }: Props) {
  return (
    <Section id="details-heading" title="League details" locked={league.published}>
      <ActionForm
        action={updateLeagueAction.bind(null, league.id)}
        submitLabel="Save details"
        className={`${card} grid gap-4 sm:grid-cols-2`}
      >
        <Field
          label="League name"
          name="name"
          defaultValue={league.name}
          required
          maxLength={100}
        />
        <Field label="Sport" name="sport" defaultValue={league.sport} required maxLength={100} />
        <Field
          label="Season starts"
          name="seasonStart"
          type="date"
          defaultValue={league.seasonStart}
          required
        />
        <Field
          label="Season ends"
          name="seasonEnd"
          type="date"
          defaultValue={league.seasonEnd}
          required
        />
        <Field
          label="Time zone (IANA, e.g. America/New_York)"
          name="timeZone"
          defaultValue={league.timeZone}
          required
          className="sm:col-span-2"
        />
      </ActionForm>
    </Section>
  );
}

export function DivisionsSection({ league }: Props) {
  return (
    <Section id="divisions-heading" title="Divisions and teams" locked={league.published}>
      {league.divisions.map((division) => (
        <div key={division.id} className={`${card} flex flex-col gap-4`}>
          <ActionForm action={renameDivisionAction.bind(null, division.id)} submitLabel="Rename">
            <Field
              label="Division name"
              name="name"
              defaultValue={division.name}
              required
              maxLength={100}
              className="min-w-48 flex-1"
            />
          </ActionForm>

          <div className="flex flex-col gap-2 pl-0 sm:pl-4">
            <h3 className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
              Teams ({division.teams.length})
            </h3>
            {division.teams.map((team) => (
              <ActionForm
                key={team.id}
                action={renameTeamAction.bind(null, team.id)}
                submitLabel="Save"
              >
                <Field
                  label={`Team name`}
                  hideLabel
                  name="name"
                  defaultValue={team.name}
                  required
                  maxLength={100}
                  className="min-w-48 flex-1"
                />
              </ActionForm>
            ))}
            {!league.published && (
              <ActionForm
                action={addTeamAction.bind(null, division.id)}
                submitLabel="Add team"
                resetOnSuccess
              >
                <Field
                  label="New team"
                  name="name"
                  placeholder="Team name"
                  required
                  maxLength={100}
                  className="min-w-48 flex-1"
                />
              </ActionForm>
            )}
          </div>
        </div>
      ))}

      {!league.published && (
        <ActionForm
          action={addDivisionAction.bind(null, league.id)}
          submitLabel="Add division"
          resetOnSuccess
        >
          <Field
            label="New division"
            name="name"
            placeholder="e.g. Competitive"
            required
            maxLength={100}
            className="min-w-48 flex-1"
          />
        </ActionForm>
      )}
    </Section>
  );
}

function SlotFields({ slot }: { slot?: ManagedLeague["venues"][number]["slots"][number] }) {
  return (
    <>
      <Field label="Date" name="date" type="date" defaultValue={slot?.date} required />
      <Field label="Start" name="start" type="time" defaultValue={slot?.start} required />
      <Field
        label="Minutes"
        name="durationMinutes"
        type="number"
        min={15}
        max={480}
        step={5}
        defaultValue={slot?.durationMinutes ?? 60}
        required
        className="w-24"
      />
    </>
  );
}

export function VenuesSection({ league }: Props) {
  return (
    <Section id="venues-heading" title="Venues and time slots" locked={league.published}>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Times are local to {league.timeZone}. Slots must fall between {league.seasonStart} and{" "}
        {league.seasonEnd}, and slots at the same venue can&apos;t overlap.
      </p>
      {league.venues.map((venue) => (
        <div key={venue.id} className={`${card} flex flex-col gap-4`}>
          <ActionForm action={renameVenueAction.bind(null, venue.id)} submitLabel="Rename">
            <Field
              label="Venue name"
              name="name"
              defaultValue={venue.name}
              required
              maxLength={100}
              className="min-w-48 flex-1"
            />
          </ActionForm>

          <div className="flex flex-col gap-3 sm:pl-4">
            <h3 className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
              Time slots ({venue.slots.length})
            </h3>
            {venue.slots.map((slot) => (
              <ActionForm
                key={slot.id}
                action={updateTimeSlotAction.bind(null, slot.id)}
                submitLabel="Save"
              >
                <SlotFields slot={slot} />
              </ActionForm>
            ))}
            {!league.published && (
              <ActionForm
                action={addTimeSlotAction.bind(null, venue.id)}
                submitLabel="Add slot"
                resetOnSuccess
              >
                <SlotFields />
              </ActionForm>
            )}
          </div>
        </div>
      ))}

      {!league.published && (
        <ActionForm
          action={addVenueAction.bind(null, league.id)}
          submitLabel="Add venue"
          resetOnSuccess
        >
          <Field
            label="New venue"
            name="name"
            placeholder="e.g. Marino Court 1"
            required
            maxLength={100}
            className="min-w-48 flex-1"
          />
        </ActionForm>
      )}
    </Section>
  );
}
