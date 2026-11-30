import { useRef, useState } from 'react';
import { Alert } from 'react-native';
import { router, usePreventRemove } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { moveWorkout, previewMove, setSkipped, type MovePreview } from '../data/calendarActions';
import { backfillWorkout } from '../data/sessions';
import type { DatedPlan } from '../data/schedule';
import { displayDate } from '../data/dates';
import { Action, Field, Message } from './Fields';
import { Body, Card } from './Screen';
import { waitForSetEntryWrites } from './setEntryQueue';

export function PlanActions({ plan, today, onChanged }: { plan: DatedPlan; today: string; onChanged: () => void }) {
  const db = useSQLiteContext();
  const [destination, setDestination] = useState(today > plan.date ? today : plan.date);
  const [performed, setPerformed] = useState(plan.date);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [error, setError] = useState('');
  usePreventRemove(busy, () => Alert.alert('Please wait', 'Wait for this calendar change to finish.'));
  async function run(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true; setBusy(true); setError('');
    try { await waitForSetEntryWrites(); await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save this change. Reopen the date and try again.'); }
    finally { working.current = false; setBusy(false); }
  }
  function move(preview: MovePreview, swap: boolean) {
    void run(async () => { await moveWorkout(db, preview, swap ? 'swap' : 'move'); onChanged(); });
  }
  if (plan.beforeStart || plan.sessionId) return null;
  if (plan.resolution === 'moved') return plan.movedTo && <Action title={`View moved workout · ${displayDate(plan.movedTo)}`} secondary
    onPress={() => router.push({ pathname: '/plan/[date]', params: { date: plan.movedTo! } })} />;
  if (plan.resolution === 'skipped') return <>
    <Action title="Undo skipped" disabled={busy} onPress={() => { void run(async () => { await setSkipped(db, plan.date, plan.revision, false); onChanged(); }); }} />
    {error && <Message text={error} />}
  </>;
  return <>
    {plan.attention && <Message text="Needs attention: this workout has no recorded session. Record it, confirm it was skipped, or reschedule it." />}
    <Action title="Edit this date’s plan" secondary disabled={busy} onPress={() => router.push({ pathname: '/workout/[weekday]', params: { weekday: plan.weekday, date: plan.date } })} />
    {plan.name && !plan.rest && <>
      {plan.date <= today && <Card title="Record a workout you did">
        <Body>Keep the scheduled date and select the date you actually trained. Enter your sets on the next screen, then explicitly Finish.</Body>
        <Field label="Date performed (YYYY-MM-DD)" value={performed} onChangeText={setPerformed} maxLength={10} autoCapitalize="none" keyboardType="numbers-and-punctuation" editable={!busy} placeholder="YYYY-MM-DD" />
        <Action title="Record this workout…" disabled={busy} onPress={() => Alert.alert('Record this workout?', `Scheduled ${displayDate(plan.date)}. Performed date: ${performed}. You will enter actual sets next.`, [
          { text: 'Cancel', style: 'cancel' }, { text: 'Record workout', onPress: () => { void run(async () => {
            const id = await backfillWorkout(db, plan.date, performed, plan.revision);
            router.push({ pathname: '/session/[id]', params: { id } });
          }); } },
        ])} />
        <Action title="Mark skipped…" secondary disabled={busy} onPress={() => Alert.alert('Mark this workout skipped?', 'This records your decision without creating any actual sets. You can undo it.', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Mark skipped', onPress: () => { void run(async () => { await setSkipped(db, plan.date, plan.revision, true); onChanged(); }); } },
        ])} />
      </Card>}
      <Card title="Move this workout">
        <Body>Move only this occurrence. Weekly templates stay the same. An occupied day requires a swap; workouts are never overwritten.</Body>
        <Field label="Move to date (YYYY-MM-DD)" value={destination} onChangeText={setDestination} maxLength={10} keyboardType="numbers-and-punctuation" editable={!busy} placeholder="YYYY-MM-DD" />
        <Action title="Review move…" disabled={busy} onPress={() => { void run(async () => {
          const preview = await previewMove(db, plan.date, destination);
          Alert.alert(preview.occupied ? 'Destination has a workout' : 'Move this workout?', preview.occupied
            ? `${preview.source.name} will move to ${displayDate(destination)}. ${preview.destination.name} will move to ${displayDate(plan.date)}. Swap these workouts?`
            : `${preview.source.name} will move from ${displayDate(plan.date)} to ${displayDate(destination)} (${preview.destination.resolution === 'moved' ? 'its original date' : preview.destination.rest ? 'currently a rest day' : 'currently unplanned'}).`, [
            { text: 'Cancel', style: 'cancel' },
            { text: preview.occupied ? 'Swap workouts' : 'Move workout', onPress: () => move(preview, preview.occupied) },
          ]);
        }); }} />
      </Card>
    </>}
    {busy && <Body>Saving…</Body>}
    {error && <Message text={error} />}
  </>;
}
