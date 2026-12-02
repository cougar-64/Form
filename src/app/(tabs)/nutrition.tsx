import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Keyboard, View } from 'react-native';
import { useFocusEffect, usePreventRemove } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { addDays, assertDate, displayDate, localDate } from '../../data/dates';
import { deleteFood, formatProtein, getNutritionDay, saveFood, saveNutritionTargets,
  type FoodDraft, type FoodEntry, type NutritionDay, type NutritionTarget } from '../../data/nutrition';
import { useLocalToday } from '../../ui/useLocalToday';
import { Action, Field, Message } from '../../ui/Fields';
import { Body, Card, Screen } from '../../ui/Screen';

type TargetEditor = { date: string; calories: string; protein: string; expected: NutritionTarget | null };
function remaining(consumed: number, target: number, unit: string, protein = false) {
  const difference = target - consumed;
  const amount = protein ? formatProtein(Math.abs(difference)) : Math.abs(difference).toLocaleString();
  return `${amount} ${unit} ${difference < 0 ? 'over target' : 'remaining'}`;
}

export default function Nutrition() {
  const db = useSQLiteContext();
  const today = useLocalToday();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const date = selectedDate ?? today;
  const [dateText, setDateText] = useState(date);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [day, setDay] = useState<NutritionDay | null>(null);
  const [draft, setDraft] = useState<FoodDraft | null>(null);
  const [targets, setTargets] = useState<TargetEditor | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const dirty = draft !== null || targets !== null;
  const blocked = busy || loading;
  const visibleDay = day?.date === date ? day : null;
  useEffect(() => setDateText(date), [date]);
  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true); setError('');
    getNutritionDay(db, date).then((value) => { if (active) { setDay(value); setLoading(false); } }, () => {
      if (active) { setLoading(false); setError('Could not load this day. Try again.'); }
    });
    return () => { active = false; };
  }, [db, date, attempt]));

  function discard() { setDraft(null); setTargets(null); setError(''); }
  usePreventRemove(dirty || busy, ({ repeat }) => {
    if (working.current) { Alert.alert('Please wait', 'Wait for your nutrition change to finish saving.'); return; }
    Alert.alert('Discard unsaved nutrition changes?', 'Only saved food and targets persist after closing Form.', [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: () => { discard(); repeat(); } },
    ]);
  });
  function changeDate(next: string | null) {
    if (working.current) return;
    try {
      if (next !== null) {
        assertDate(next);
        if (next > localDate()) throw new Error('Choose today or a past date.');
      }
      const change = () => { discard(); setNotice(''); setDatePickerOpen(false); setSelectedDate(next); setAttempt((n) => n + 1); };
      if (dirty) Alert.alert('Discard unsaved changes?', 'Save your food or targets before changing days, or discard these edits.', [
        { text: 'Keep editing', style: 'cancel' }, { text: 'Discard and change day', style: 'destructive', onPress: change },
      ]);
      else change();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Choose a valid date.'); }
  }
  async function run(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true; setBusy(true); setError(''); setNotice(''); Keyboard.dismiss();
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Your nutrition change could not be saved. Try again.'); }
    finally { working.current = false; setBusy(false); }
  }
  function edit(entry: FoodEntry) {
    setNotice(''); setError('');
    setDraft({ id: entry.id, revision: entry.revision, date: entry.entry_date, name: entry.name,
      calories: String(entry.calories), protein: formatProtein(entry.protein_tenths) });
  }
  return (
    <Screen title="Daily nutrition" subtitle={`${displayDate(date)}${date === today ? ' · Today' : ''}`}>
      <Body>Calories and protein are your estimates. Correct earlier days whenever you need to.</Body>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Action title="Previous" secondary disabled={blocked || date <= '0001-01-01'} onPress={() => changeDate(addDays(date, -1))} /></View>
        <View style={{ flex: 1 }}><Action title="Today" secondary disabled={busy} onPress={() => changeDate(null)} /></View>
        <View style={{ flex: 1 }}><Action title="Next" secondary disabled={blocked || date >= today} onPress={() => changeDate(addDays(date, 1))} /></View>
      </View>
      <Action title={datePickerOpen ? 'Close date selection' : 'Choose another date'} secondary disabled={busy} onPress={() => setDatePickerOpen((open) => !open)} />
      {datePickerOpen && <>
        <Field label="View date (YYYY-MM-DD)" value={dateText} onChangeText={setDateText} editable={!busy} keyboardType="numbers-and-punctuation" maxLength={10} autoCorrect={false} autoCapitalize="none" />
        <Action title="View this day" secondary disabled={busy} onPress={() => changeDate(dateText.trim())} />
      </>}
      {loading && <Body>Loading nutrition…</Body>}
      {error !== '' && !dirty && <><Message text={error} /><Action title="Reload this day" secondary disabled={busy} onPress={() => setAttempt((n) => n + 1)} /></>}
      {notice !== '' && <Message text={notice} />}
      {visibleDay && <>
        <Card title="Estimated daily totals">
          <Body>Calories: {visibleDay.calories.toLocaleString()} kcal</Body>
          <Body>{visibleDay.target?.calories != null
            ? `Target: ${visibleDay.target.calories.toLocaleString()} kcal · ${remaining(visibleDay.calories, visibleDay.target.calories, 'kcal')}` : 'Calorie target not set'}</Body>
          <Body>Protein: {formatProtein(visibleDay.proteinTenths)} g</Body>
          <Body>{visibleDay.target?.protein_tenths != null
            ? `Target: ${formatProtein(visibleDay.target.protein_tenths)} g · ${remaining(visibleDay.proteinTenths, visibleDay.target.protein_tenths, 'g', true)}` : 'Protein target not set'}</Body>
          {visibleDay.entries.length === 0 && <Body>No food recorded for this day. Totals include saved entries only.</Body>}
        </Card>
        {!dirty && <>
          <Action title="Add food" disabled={blocked || date > today} onPress={() => {
            setNotice(''); setDraft({ id: null, revision: null, date, name: '', calories: '', protein: '' });
          }} />
          {date === today && <Action title="Edit daily targets" secondary disabled={blocked} onPress={() => {
            setNotice(''); setTargets({ date: localDate(), calories: visibleDay.target?.calories == null ? '' : String(visibleDay.target.calories),
              protein: visibleDay.target?.protein_tenths == null ? '' : formatProtein(visibleDay.target.protein_tenths), expected: visibleDay.target });
          }} />}
        </>}
        {date !== today && <Body>This day keeps its historical targets. Change targets from Today to affect today and future days.</Body>}
      </>}
      {draft && <Card title={draft.id === null ? 'Add estimated food' : 'Edit estimated food'}>
        <Body>Food date: {displayDate(draft.date)}. These edits are not saved yet.</Body>
        <Field label="Food name" value={draft.name} onChangeText={(name) => setDraft({ ...draft, name })} maxLength={120} editable={!busy} autoFocus placeholder="For example, Greek yogurt" />
        <Field label="Estimated calories (kcal)" value={draft.calories} onChangeText={(calories) => setDraft({ ...draft, calories })} keyboardType="number-pad" maxLength={6} editable={!busy} placeholder="Enter calories" />
        <Field label="Estimated protein (grams)" value={draft.protein} onChangeText={(protein) => setDraft({ ...draft, protein })} keyboardType="decimal-pad" maxLength={7} editable={!busy} placeholder="Enter grams, for example 17.5" />
        {error !== '' && <Message text={error} />}
        <Action title={busy ? 'Saving…' : 'Save food'} disabled={busy} onPress={() => { void run(async () => {
          await saveFood(db, draft);
          setDraft(null); setSelectedDate(draft.date); setAttempt((n) => n + 1); setNotice('Food saved.');
        }); }} />
        <Action title="Cancel food changes" secondary disabled={busy} onPress={() => { setDraft(null); setError(''); }} />
      </Card>}
      {targets && <Card title="Targets from today onward">
        <Body>Effective {displayDate(targets.date)}. Earlier targets stay the same. Leave a field blank for no target.</Body>
        <Field label="Daily calorie target (kcal, optional)" value={targets.calories} onChangeText={(calories) => setTargets({ ...targets, calories })} keyboardType="number-pad" maxLength={6} editable={!busy} autoFocus />
        <Field label="Daily protein target (grams, optional)" value={targets.protein} onChangeText={(protein) => setTargets({ ...targets, protein })} keyboardType="decimal-pad" maxLength={7} editable={!busy} />
        {error !== '' && <Message text={error} />}
        <Action title={busy ? 'Saving…' : 'Save targets from today'} disabled={busy} onPress={() => { void run(async () => {
          await saveNutritionTargets(db, targets.calories, targets.protein, targets.expected, targets.date);
          setTargets(null); setAttempt((n) => n + 1); setNotice('Targets saved from today onward.');
        }); }} />
        <Action title="Cancel target changes" secondary disabled={busy} onPress={() => { setTargets(null); setError(''); }} />
      </Card>}
      {visibleDay?.entries.map((entry) => <Card key={entry.id} title={entry.name}>
        <Body>Estimated {entry.calories.toLocaleString()} kcal · {formatProtein(entry.protein_tenths)} g protein</Body>
        <Action title={`Edit ${entry.name}`} secondary disabled={blocked || dirty} onPress={() => edit(entry)} />
        <Action title={`Delete ${entry.name}…`} secondary disabled={blocked || dirty} onPress={() => Alert.alert('Delete food entry?', `Remove ${entry.name} from ${displayDate(entry.entry_date)}?`, [
          { text: 'Cancel', style: 'cancel' }, { text: 'Delete entry', style: 'destructive', onPress: () => { void run(async () => {
            await deleteFood(db, entry); setAttempt((n) => n + 1); setNotice('Food entry deleted.');
          }); } },
        ])} />
      </Card>)}
    </Screen>
  );
}
