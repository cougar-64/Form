# Form

An offline-first iPhone workout tracker built with Expo, TypeScript, and SQLite.

## Milestone 1

Four-tab shell, light/dark appearance, a persisted weight-unit preference (pounds by default), and transactional, versioned database initialization.

## Milestone 2 — workout builder

Use **Edit weekly templates** from Calendar to open the weekday template list. Monday through Saturday begin unconfigured; Sunday begins as rest. Each day has an independent workout, even when names repeat.

The builder supports workout/rest selection, a name, optional informational warmups, exercise search, custom exercise creation, planned sets, reps or rep ranges, optional weights and units, exercise removal, and reordering. The small starter library makes no training recommendations. New planned sets, reps, and weights are blank until entered. Dumbbells use weight per hand; bars use total load; machines use the displayed setting; bodyweight exercises do not require a load. Separate machine or exercise variations should use distinct names.

Saving a weekday atomically creates a new routine revision and changes only that weekday's current pointer. Older revisions remain intact. Stale edits are rejected rather than overwriting a newer save. Planned values never create actual lifts or personal records. Dated occurrences are introduced in milestone 3 and logging in milestone 4 below; recurrence exceptions and records remain later milestones.

Custom exercise creation saves the library entry immediately and adds it to the current workout draft. Discarding that workout draft does not delete the library entry. Workout drafts are held in memory: leaving prompts before discarding, but terminating the app can lose unsaved edits. Saved plans persist across restarts.

Builder review checklist:

- Create Monday's Push workout and a different Thursday Push workout; edit Monday and confirm Thursday is unchanged.
- Add a library exercise and a custom dumbbell exercise; enter sets, a rep range such as `8-12`, and an optional fractional weight.
- Add a bodyweight exercise; confirm no external load is required.
- Reorder and remove exercises, save, reopen the editor, and restart the app to verify persistence and order.
- Try blank names, zero sets, reversed rep ranges, negative weights, and duplicate custom names; confirm clear validation.
- Try leaving with unsaved edits; keep editing or explicitly discard. Sunday can be changed from rest to a workout and back.
- Review with larger text, the keyboard open, VoiceOver, and dark appearance.

Milestone 2 verification: all eight automated tests and TypeScript checking pass; the production iOS bundle exports and the final native Release build succeeds. In an isolated iPhone 17 Pro simulator, native initialization upgraded a version 1 fixture to version 2, retained kilograms, and created seven weekday slots. Interactive builder entry, keyboard/discard dialogs, and accessibility still need the owner's simulator review. Existing simulators and the physical iPhone were not modified for these checks.

## Milestone 3 — repeating weekly calendar

Calendar shows dated Monday–Sunday weeks with Previous week, This week, and Next week controls. Each date opens its planned routine and exercises. Home shows today's local date, routine, muscle groups, warmup instructions, planned sets/reps, and optional weights with loading conventions.

Home is limited to today's workout (or a rest/unplanned state), with centered headings and text. An unfinished session from an earlier start date stays visible until explicitly finished, including across midnight. Weekly shortcuts and general unit preferences are not shown there. Weight-unit preferences are available through **My Progress → Settings** in the navigation header; existing saved preferences are preserved. Actual set units are chosen alongside the set entries. Other screens retain their usual text alignment. The visual part of milestone 9 has been moved forward for the warm dark preview below.

The repeating schedule begins on the device's local date when the upgraded app first initializes. Version 2 templates and preferences are preserved. Earlier dates show **Before schedule began** and do not create occurrences or missed-workout flags. An unconfigured weekday is distinct from an explicit rest day. The app refreshes today's date when focused, when foregrounded, and periodically while open.

Schema version 3 stores effective-dated weekday rules separately from unique dated occurrences and immutable routine revisions. Rules reconstruct historical plans even for past dates that were never opened. Reading a week creates occurrences on demand with stable IDs. Template saves from today onward atomically update the rule and already-created upcoming occurrences for only that weekday; past plans retain their prior revisions. Calendar date arithmetic uses date-only values, avoiding UTC conversion and daylight-saving offsets in day assignment.

Calendar entries remain plans until a session is started. Milestone 4 adds in-progress/completed labels and links to recorded workouts; absence of a session does not imply skipped. Started sessions retain their original planned context against later same-day edits. Milestone 6 below adds one-off edits, moves/swaps, skipped decisions, attention actions, and backfilling.

Navigation hooks, theming, and the unsaved-edit guard use Expo Router's own exports so they share its navigation context. The unused external React Navigation dependency was removed. This also corrects a startup/navigation failure exposed by the native calendar check. See the [Expo Router SDK 58 migration guide](https://docs.expo.dev/router/migrate/sdk-57-to-58/) for the updated removal-prevention API.

Calendar review checklist (fully reload Form after this schema change):

- Confirm your saved templates and weight preference remain after upgrading.
- Build a weekday template and check its next occurrence in Calendar; inspect its full dated plan.
- Navigate several weeks forward and backward; weekdays must stay Monday–Sunday, including across New Year.
- Confirm Sunday repeats as rest unless edited, and unconfigured days say **Not planned yet**.
- Open a week before the schedule start; verify earlier dates say **Before schedule began**.
- Edit a template, confirm upcoming occurrences change and other weekdays remain independent, then reopen to check persistence.
- On later days, verify earlier dated plans retain their original exercises after a template edit.

Milestone 3 verification: all 17 automated tests and TypeScript checking pass, the production iOS bundle exports, and the final native Release build succeeds. A fresh native upgrade of an isolated version 2 fixture reached version 3, retained its custom routine and kilograms, set the local schedule start date, and created today's dated occurrence. Home was visually checked with the routine, warmups, rep range, and per-hand weight displayed. Interactive week navigation, template/discard actions, and accessibility remain owner-review checks.

## Milestone 4 — workout sessions and actual sets

Home provides **Start workout** for a planned training day. Start captures the local date, UTC start timestamp and device timezone, copies routine/exercise labels and planned values into a separate session, and locks the dated plan. One session per performed date and one active session are enforced in SQLite. Repeated Start requests resume the existing workout. Starting a rest/unconfigured day is not supported; configure that weekday in Calendar first.

Exercises can be logged in any order directly on Home. Each exercise has a heading and a compact four-column table: **Previous | Set | Weight | Reps**. Previous shows the earlier saved set's weight/reps for that position and is read-only; Weight and Reps are editable. Planned set slots begin blank unless today's actual values or a locally stored edit already exist. No values are copied from previous or planned performance into actual entries. Tap the unit beside a weight to change that entry's unit without automatic numeric conversion. Bodyweight rows show BW and need only reps. Add/remove set rows and use one **Save sets** button per exercise; separate reference, saved-actual and draft panels are no longer shown.

Completely blank slots are unperformed and are omitted on Save sets, so a single set can be logged while other planned slots remain empty. Partly filled rows require correction; they are not silently discarded. Set positions and saved-set IDs remain stable, including when earlier slots are blank. Removing recorded sets requires confirmation. Weighted sets require a nonnegative load (up to three decimal places) and whole reps from 1–1,000. Actual loads remain integer thousandths.

Edits are queued for local persistence immediately, independently of recorded sets. The small **Unsaved sets** status means they have not yet been committed as actual performance; Save sets records them and **Reset changes** returns to the saved values. Partial edits still recover after reopening once the pending write has finished. A shared queue serializes writes across inline exercise tables. Saving one exercise does not reload/unmount the others; tab focus refresh waits for queued writes and preserves local edits. Failed writes support retry/reloading stored values, and removal from a screen warns before losing unpersisted edits. Force-closing while **Saving changes…** is visible can lose that last unconfirmed input. The standalone log route uses the same compact table.

Recording every planned set does not complete the workout. **Finish workout** is explicit, blocks pending drafts until saved/discarded, and asks for confirmation when planned sets/exercises remain unrecorded. A confirmed partial workout is completed. Completed workouts remain editable without changing their completion status or original finish timestamp. Previous performance selects the latest earlier session containing actual saved sets for that exercise, including weights/units; drafts and personal bests are not used.

Additional library/custom exercises can be added to this session only. Creating a custom exercise saves its library entry even if adding to the session subsequently fails. Weekly template changes and today's started session stay independent; milestone 6 adds scope choices for unstarted dated plans and a weekly-template link from session logging. Calendar → dated plan → **View or edit recorded workout** provides access to earlier saved entries. A workout crossing midnight remains assigned to its start date and is resumed on Home until Finish; the next day's workout can then start.

Schema version 4 adds workout sessions, session exercise snapshots, versioned draft payloads, integer-load actual sets, and a lock on dated occurrences. Migration retains version 3 routines, dates, identities, and unit preferences. Actual-set commits and Start/Finish operations are transactional; stale editor revisions cannot overwrite newer edits.

Logging review checklist (fully reload Form so schema version 4 initializes):

- Set up today's weekday template, then Start. Confirm each exercise heading has Previous, Set, Weight and Reps columns; only the latter two values are editable.
- Type partial values, wait for saving to finish, close/reopen Form, and verify they return without becoming recorded performance.
- Save one set while other slots are completely blank. Confirm it retains its set number, and partial rows produce validation rather than data loss.
- Edit two different exercises, save one, and verify the other retains its values. Switch tabs and return; the edits should remain.
- Add a set, correct existing values, and remove a recorded set with confirmation. Check saved values after reopening.
- Add a library or custom exercise; confirm its weekly template stays unchanged.
- Attempt Finish with changed sets; save/reset them. Finish partially, cancel the confirmation once, then explicitly confirm it.
- Record all planned sets and verify the workout still waits for Finish.
- Edit today's weekly template after Start and confirm the started workout keeps its original planned exercises.
- View a completed workout through Calendar, edit its sets, and confirm it stays completed.
- Review keyboard handling, save-failure/retry messaging, larger text, VoiceOver, and the midnight/resume flow on the simulator.

Milestone 4 verification: TypeScript checking, all 30 automated tests, production iOS export, and the native Release build pass. An isolated simulator upgraded a version 3 fixture to version 4 while preserving its routine, occurrence ID and kilograms preference, and created no session before Start. A recovery fixture restored an in-progress session, an actual set, a separate incomplete edit, and the locked plan. The compact table was subsequently checked in an isolated native simulator with three previous sets and three current slots, showing previous weights/reps beside editable current values. Tests also cover blank-slot omission, preserved set numbers, partial-row rejection and serialized writes across exercises. Real typing/keyboard interactions, Start/Finish confirmations, tab-switch editing and accessibility remain owner-review checks. Verification simulators are separate from existing simulators and the physical iPhone.

## Milestone 5 — backup and restore

Open **My Progress → Settings → Backup and restore**. **Export backup** opens the iOS share sheet; choose **Save to Files** and a folder. Backups are unencrypted JSON files, capped at 25 MB. The app does not upload them automatically; the destination you choose controls where they are stored. Keep an exported copy outside Form's app storage so deleting Form does not delete your only copy. The share API cannot distinguish a saved export from a cancelled share sheet, so Form asks you to check the selected folder rather than claiming that saving succeeded.

The backup contains all current persisted data: unit preferences, custom and starter exercises, independent weekday templates and their historical revisions, effective-dated schedule rules, dated occurrences and locked plans, completed/in-progress sessions, actual sets, recoverable set edits, and ID sequence high-water marks. Unsaved workout-builder changes held only in memory are not included. Plans, occurrences, and actual sessions remain separate. Milestone 6 advances the database to schema version 5; backup format version 1 now accepts both schema 4 and 5, upgrading older backups with default calendar metadata. Unsupported versions are rejected with a compatibility message. Schema 5 backups include skips, move origins/destinations, occurrence revisions, and the live/backfill distinction.

**Choose backup to restore** opens Files and copies the selected JSON into app cache. Form checks the envelope, version, expected tables and columns, field types, required settings and weekdays, dates, draft payloads, SQLite constraints, and relationships. It first restores into a disposable cache database built from Form's own schema. No SQL/schema from the file is executed. A preview shows the file date and counts; **Restore this backup…** then requires explicit confirmation to replace all current data, without merging. Export current data first if you want to retain it. Replacement repeats validation inside one transaction; a failed restore rolls back the replacement. **Continue to Form** resets navigation to Home and discards cached screen/editor state. Temporary exported, imported and validation files are removed after use where possible; the OS can reclaim remaining cache files.

Files integration uses [Expo FileSystem](https://docs.expo.dev/versions/v58.0.0/sdk/filesystem/), [DocumentPicker](https://docs.expo.dev/versions/latest/sdk/document-picker/), and [Sharing](https://docs.expo.dev/versions/latest/sdk/sharing/). These add native dependencies: **rebuild the simulator app once**, rather than relying on Fast Refresh alone. From the project terminal, run `npm exec -- expo prebuild --platform ios`, then open `ios/Form.xcworkspace` in Xcode and Run with an iPhone simulator selected. Keep Metro running with `npm start -- --localhost` in another terminal. No physical iPhone or Automation permission is needed.

Backup review checklist:

- Export a backup and save it to a folder you can find again in Files.
- Change the weight preference or a routine, choose that backup, check the preview, and cancel. Confirm your current data remains.
- Choose the same backup, confirm replacement, then Continue. Confirm the original preference, routine, calendar, recorded sets, and incomplete edits return. Close/reopen and check again.
- Try a malformed JSON file or a JSON file that is not a Form backup. Confirm a clear error and unchanged data.
- Cancel the Files picker and the export sheet. Neither should report a completed restore or confirmed file save.
- Review the confirmation, Files flow, larger text, and VoiceOver in the simulator.

Milestone 5 verification: TypeScript checking, all 37 automated tests, production iOS export, and native Release compilation pass. Tests cover full-table/file-reopen round trips, completed and active workouts, bodyweight and fractional loads, previous performance, independent drafts, preserved IDs and sequence high-water marks, repeated replacement, isolated staging, incompatible/malformed files, invalid relationships and data, and rollback after a simulated failure midway through insertion. An isolated native simulator also passed SQLite snapshot/staging/replacement checks, rejection and rollback of a broken reference, native file write/read, and sharing availability. The Settings layout was visually checked. A temporary harness verified that continuing after restore resets navigation to a fresh Home tab with the old Settings/editor stack removed; Expo SDK 58 requires a complete reset state. Interactive Files/share-sheet completion, confirmation tapping, and accessibility remain owner-review checks.

## Milestone 6 — dated edits, moves, and backfilling

Home still focuses on today's plan and now provides **Edit today’s plan** before Start. Calendar → dated plan → **Edit this date’s plan** opens the same workout builder with an explicit scope: **Only this date** (default), or **This date and all future [weekday]s**. Past unrecorded dates allow only a one-day edit. Each weekday stays independent, including differently configured Push days. A future-scope save replaces subsequent repeating rules for that weekday from the selected date onward while retaining other one-day exceptions and all started sessions. The selected one-day exception can itself be replaced explicitly with this scope. Saving a future date does not rewrite earlier occurrences. The existing weekly-template editor continues to apply from today onward.

Past planned training days with no session show **Needs attention · Unlogged**, rather than being assumed skipped. Open the date to record it, explicitly **Mark skipped…**, or move it. Skipping keeps the planned workout but creates no session or actual sets; **Undo skipped** returns it to the unresolved state. Future days cannot be marked skipped in advance. Undo a skipped decision before editing, recording or moving that workout.

**Move this workout** accepts a destination date in YYYY-MM-DD form, today or later, and presents a review before mutation. An occupied training day offers **Swap workouts** or **Cancel**. Rest/unplanned days can receive a confirmed move. Started/recorded destinations cannot be replaced or swapped, even if their actual performed date differs. Moves apply to one occurrence; automatic permanent weekday moves are not included in this increment. One workout per day remains the v1 rule. Both sides of a swap and both markers of a move are saved transactionally, with stale-preview checks.

Each calendar date keeps its stable occurrence identity. A move retains a moved-from marker, copies the immutable plan into the receiving weekday, and stores the original scheduled date separately. Session logs are never moved between occurrences. Chained moves and swaps update earlier moved-from links to follow the workout; returning to its original date is supported when that marker still points to it. Unrelated moved-from markers and skipped decisions are protected from replacement. Later recurring edits preserve moved/swapped plans and one-day changes, including their exercise order and loading targets. Template changes stay in the workout builder; date movement stays in Calendar.

**Record this workout…** on a date no later than today lets you select the actual performed date, independently of its scheduled date. The performed date cannot be in the future or already contain a session. Recording creates a backfill session with blank actual sets and still requires an explicit Finish, including the usual partial-workout confirmation. Finish an existing active session first. The selected performed date drives previous-performance ordering; the original calendar plan retains its own date and shows the performed date. Backfill `started_at`/timezone describe when logging began, not an invented historical workout start time. Existing session-date correction remains outside this increment.

Started plans remain locked in this increment: their actual sets stay editable and exercises can still be added to that session. **Edit weekly templates** from logging opens future routine editing without changing the session snapshot. Scope choices for changing the unstarted plan are separate from logging actual performance. The visual preview below moves part of milestone 9 forward; native date-picker polish and the remaining accessibility/general usability review are still pending.

Schema version 5 adds occurrence resolution, original/moved-to dates, a stale-edit revision, and a session entry-kind field. The upgrade preserves version 4 identities, saved sets, preferences, and incomplete drafts. No native dependency changes are required for milestone 6: fully reload the already-rebuilt milestone 5 app to run initialization. If the simulator still reports a missing Files/picker module, complete the milestone 5 native rebuild first. Do not delete the app or reset its data.

Calendar review checklist:

- Reload Form, confirm existing routines, actual sets and partial edits remain, then open Home → Edit today’s plan.
- Save a one-day change and verify the next occurrence of that weekday and the other Push day stay unchanged.
- Choose the future scope, make a change, and verify later occurrences of that weekday update while other one-day exceptions remain.
- Open a past unlogged plan. Mark it skipped, cancel once, confirm it, and undo it. No actual sets should appear.
- Review a move to an unplanned/rest day; cancel once, then confirm. Check the original-date marker and destination plan.
- Review an occupied destination. Cancel preserves both workouts; explicitly swapping keeps both with their original-date labels.
- Record a past planned workout with a different, unused performed date. Enter actual sets, Finish explicitly, then check both dates in Calendar and reopen the recorded session.
- Try an invalid date, an occupied performed date, an already-started destination, and backfill while another session is active. Each should leave saved data intact with a clear explanation.
- Restart Form and export/restore a backup. Check that skips, moves, one-off edits and the performed date persist. An older schema 4 Form backup should also restore successfully.
- Review date-keyboard entry, confirmation dialogs, large text and VoiceOver in the simulator.

Milestone 6 verification: TypeScript, all 48 automated tests, production iOS export and native Release compilation pass. Tests cover one-day/future scope isolation, explicit skipped decisions, moved-plan preservation, chained moves/returns and swap links, occupied/stale/started conflicts, separate backfill dates and explicit Finish, transaction rollback, schema 4 upgrade, legacy backup restore and schema 5 backup round trips. An isolated native simulator upgraded a schema 4 fixture while preserving its session identity and incomplete draft, and passed production SQLite actions for one-off preservation, overwrite rejection, explicit swaps, move origins, separate backfill dates, attention/skip decisions and backup round trips. The dated-plan screen and attention/edit controls were visually checked. Actual date entry, confirmation tapping, scope selection, navigation and accessibility remain owner-review checks. Verification used temporary data and a separate simulator.

## Early milestone 9 preview — warm dark visual direction

The owner moved visual polish ahead of nutrition/progress to prepare for an earlier demo. Form now uses warm near-black backgrounds, charcoal cards, cream text, red primary actions, and restrained bronze highlights. The current preview always uses this dark palette, including when the device uses light appearance. Native navigation, status bar, alerts and input keyboards follow the app's dark appearance. A later light-mode preference is not implemented in this preview.

Shared colors live in `src/ui/theme.ts`: background `#100E0D`, cards `#1E1A18`, primary red `#CA3C32`, text `#F7F0E8`, and bronze `#C5A17B`. White-on-red primary button text measures 4.75:1 contrast; secondary and bronze text on cards measure 8.80:1 and 7.20:1. Editable field boundaries exceed 3:1 against their backgrounds. Selected choices also use a checkmark and accessibility checked state. Disabled controls retain their disabled accessibility state and use a separate muted treatment.

The header uses a bold FORM wordmark with small red/bronze plate bars. Screen/card headings have heavier type, tighter spacing and smaller corner radii. Home retains its centered, today-only layout. Logging retains Previous / Set / Weight / Reps, with bronze previous values, brighter tabular actual values, dark input surfaces, stronger editable borders and 44-point unit controls. Shared styling carries through Calendar, the builder, backup/restore, Settings and the existing placeholder tabs. This is a visual direction for review, not completion of milestone 9's full accessibility checklist.

These are TypeScript-only changes: Fast Refresh or a full reload shows them in an existing compatible development build. No database migration or additional native dependencies are introduced. Review Home before and after Start, keyboard entry, larger text/VoiceOver, Calendar, builder choices, and Settings before committing to the palette.

Preview verification: TypeScript, all 48 existing tests, production iOS export and native Release compilation pass. An isolated simulator was visually checked with previous and current set values, the FORM header, navigation, bronze selected-unit controls and a red primary action in Settings. Active typing, keyboard behavior, large text and VoiceOver still need hands-on review. Sample data was confined to the temporary verification app.

## Local development

Use Node 24 LTS, npm, and Xcode with iOS development tools installed.

Native builds also require CocoaPods (`brew install cocoapods`).

```sh
npm ci
npm run typecheck
npm test
npm exec -- expo prebuild --platform ios
open ios/Form.xcworkspace
```

On a fresh checkout, prebuild generates the native project and installs native dependencies. In Xcode choose the Form scheme and an **iPhone simulator**, then Run. Xcode 27 uses Device Hub for simulated devices. Generated `ios/`, dependencies, and build output are ignored rather than maintained as source.

For everyday sessions, start `npm start -- --localhost` in WebStorm's terminal, leave it running, then launch Form from Xcode with a simulator destination. If the development client needs a server address, use `http://localhost:8081` (or the port printed in the terminal). Do not press `i` or use `npm run ios` in this workflow: Xcode launches the simulator, avoiding WebStorm-to-System Events automation. The physical iPhone stays disconnected with Developer Mode off. Stop the app and server and close the tools between sessions; saved simulator data remains unless the app or simulator is deleted/reset.

`npm run ios` remains available as an alternative CLI launcher, but simulator launch may request Automation permissions. No such permission is needed for the Xcode-first workflow. Ordinary TypeScript changes use Fast Refresh; database migration changes require a full app reload so initialization runs again. Newly added routes get their TypeScript declarations from Expo when the development server starts.

After the milestone 3 dependency/import change, restart the server with `npm start -- --localhost --clear`, then stop/run Form in Xcode using your simulator. This clears cached navigation modules and reruns database initialization.

For a physical iPhone, enable Developer Mode, connect and trust it, add your Apple Account in Xcode, then use `npm run ios:device`. Signing may require selecting your Personal Team in the generated Xcode project. The bundle identifier is `com.samuelbird.form`; change it in `app.json` before first installation if it is unavailable.

Free Personal Team signing expires after seven days. Rebuild/reinstall rather than deleting the app: deletion removes local data. Installation and signing must be verified on your phone before relying on Form.

For gym/offline checks use `npm run ios:release`. This builds with bundled JavaScript rather than relying on Metro. Development builds use `npm start` for live editing; they are not the offline acceptance build.

## Persistence and verification

`src/data/migrations.ts` initializes `form.db` through `expo-sqlite`. Initialization runs before screens open. Each schema upgrade must be transactional, preserve existing data, and advance `PRAGMA user_version`. A newer unsupported schema is rejected without resetting it.

Tests exercise the production migration SQL against Node's real SQLite engine, covering file reopen, repeated migration, forward-version rejection, and rollback. They do not replace testing Expo SQLite on an iPhone.

Device acceptance checklist:

- Open each of the four tabs with large text and VoiceOver; confirm the warm dark preview is consistent under both device appearance settings.
- Change pounds to kilograms, force-close, and reopen; confirm kilograms remains selected.
- Install an updated build over the existing installation; confirm the preference remains.
- Open a Release build in airplane mode with the laptop disconnected.
- Restore pounds after verification if preferred.

Verified during milestone 1: TypeScript checking; three SQLite migration tests; production iOS JavaScript export; native Release compilation and launch on an iPhone 17 Pro simulator running iOS 26.5. The running native app created schema version 1 and loaded the default pounds preference. The native verification project and build artifacts were generated in temporary storage outside this repository.

The owner subsequently confirmed that all four tabs opened on the physical iPhone and the weight preference survived closing/reopening. The phone app was then deleted and Developer Mode switched off. Further work uses the simulator by default. VoiceOver/large-text interaction, preference persistence across app upgrades, and the full airplane-mode check remain pending. CocoaPods was installed through Homebrew to enable the native build.

Schema versions 2–5 add the exercise catalog, immutable routines, calendar, session logging and dated exceptions described above while preserving existing preferences and plans. Tests cover independent weekdays, retained history, stale edit rejection, failed-save/Start rollback, rep ranges, loading conventions, units, draft/actual file reopen, invalid input, schema upgrades, recurrence, historical reconstruction, explicit/partial Finish, previous performance, midnight/date boundaries, calendar actions, backfill, and backup/restore. Future milestones add nutrition and progress in the approved order. Personal Goals and nutrition progress summaries are deferred.

The initial dependency audit reports three moderate advisories through Expo's fingerprint/minimatch build-tool dependency chain. npm's suggested automatic fix downgrades Expo to an older major; it has not been applied. Recheck compatible upstream fixes before release.

## Later-version roadmap

- **Routine sharing (v2/v3 candidate):** Share a planned workout routine with another person. Define the sharing format, whether recipients can import an editable copy, and how custom exercises are included before implementation. Keep personal workout history, records, nutrition, and body measurements out of routine-sharing content. The release version and delivery method remain undecided; this is outside v1.

## AI attribution

After each file-changing task, append an entry to `AI-ATTRIBUTION.md` using the date, every changed/new project file, tool, requested task, and `Review: TODO`. The developer fills in the review line.
