import { useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useNavigation, usePreventRemove, type NativeStackNavigationProp } from 'expo-router';
import { deleteDatabaseAsync, openDatabaseAsync, useSQLiteContext } from 'expo-sqlite';
import { File, Paths } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { describeBackup, exportBackup, MAX_BACKUP_SIZE, parseBackup, restoreBackup, type Backup } from '../data/backup';
import { migrateDatabase } from '../data/migrations';
import { Action, Message } from './Fields';
import { Body, Card } from './Screen';
import { waitForSetEntryWrites } from './setEntryQueue';

type Preview = { text: string; backup: Backup; name: string };
function removeCacheFile(file: File | undefined) {
  try { if (file?.exists) file.delete(); } catch { /* The OS can reclaim cache files later. */ }
}

export function BackupControls({ onBusyChange, onRestored, disabled = false }: {
  onBusyChange: (busy: boolean) => void; onRestored: () => void; disabled?: boolean;
}) {
  const db = useSQLiteContext();
  const navigation = useNavigation<NativeStackNavigationProp<{ '(tabs)': undefined; settings: undefined }>>();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [restored, setRestored] = useState(false);
  const [leavingAfterRestore, setLeavingAfterRestore] = useState(false);
  const disableRemovalGuard = usePreventRemove((busy || restored) && !leavingAfterRestore, () => {
    if (busy) Alert.alert('Please wait', 'Finish this backup operation before leaving Settings.');
    else Alert.alert('Reload restored data', 'Continue to Form to open your restored data.', [
      { text: 'Continue to Form', onPress: continueAfterRestore },
    ]);
  });
  function continueAfterRestore() {
    setLeavingAfterRestore(true);
    disableRemovalGuard();
    // SDK 58 requires a complete reset state. A fresh tabs route drops every
    // cached editor and lets the tab navigator initialize on Home again.
    navigation.reset({ ...navigation.getState(), index: 0,
      routes: [{ name: '(tabs)', key: `(tabs):restored-${Date.now()}` }],
    });
  }

  async function run(task: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); onBusyChange(true); setMessage('');
    try { await waitForSetEntryWrites(); await task(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'The backup operation could not finish. Try again.'); }
    finally { busyRef.current = false; setBusy(false); onBusyChange(false); }
  }

  async function shareBackup() {
    let file: File | undefined;
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error('File export is unavailable on this device.');
      const text = await exportBackup(db);
      file = new File(Paths.cache, `Form-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      await file.write(text);
      if (file.size > MAX_BACKUP_SIZE) throw new Error('This backup is too large (maximum 25 MB).');
      await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: 'Save Form backup' });
      // iOS does not tell shareAsync whether Save to Files completed or was cancelled.
      setMessage('Export sheet closed. If you chose Save to Files, check your chosen folder for the backup.');
    } finally { removeCacheFile(file); }
  }

  async function chooseBackup() {
    setPreview(null);
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/json', copyToCacheDirectory: true, multiple: false });
    if (result.canceled) { setMessage('Restore cancelled. Your current data is unchanged.'); return; }
    const asset = result.assets[0];
    if (!asset) throw new Error('No backup file was selected.');
    const file = new File(asset.uri);
    try {
      if (file.size > MAX_BACKUP_SIZE) throw new Error('This backup is too large (maximum 25 MB).');
      const text = await file.text();
      parseBackup(text);
      // Never open a database supplied by the file. Validate data against our own schema.
      // Expo's exclusive transactions open a second connection, so :memory:
      // would not share its schema. Use a disposable file in the app cache.
      const stagingName = `form-backup-validation-${Date.now()}.db`;
      const staging = await openDatabaseAsync(stagingName, { useNewConnection: true }, Paths.cache.uri);
      try {
        await migrateDatabase(staging);
        const backup = await restoreBackup(staging, text);
        setPreview({ text, backup, name: asset.name });
      } catch {
        throw new Error('Backup could not be validated. Choose an intact backup exported by a compatible version of Form. Your current data is unchanged.');
      } finally {
        await staging.closeAsync();
        try { await deleteDatabaseAsync(stagingName, Paths.cache.uri); } catch { /* Cache is reclaimable. */ }
      }
    } finally { removeCacheFile(file); }
  }

  function confirmRestore() {
    if (!preview || busyRef.current) return;
    const selected = preview;
    Alert.alert('Replace all Form data?',
      'This replaces your current routines, schedule, workouts, drafts, and preferences with the selected backup. It does not merge them. Export your current data first if you want to keep it.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Replace and restore', style: 'destructive', onPress: () => { void run(async () => {
          try { await restoreBackup(db, selected.text); }
          catch { throw new Error('Restore failed. Your current data was kept. Please try again.'); }
          setPreview(null); setRestored(true); onRestored();
        }); } },
      ]);
  }

  if (restored) return (
    <Card title="Backup restored">
      <Body>Your routines, schedule, workouts, drafts, and settings have been restored. Continue to reload Form with this data.</Body>
      <Action title="Continue to Form" disabled={busy} onPress={continueAfterRestore} />
    </Card>
  );
  return (
    <Card title="Backup and restore">
      <Body>Keep a copy of your routines, schedule, workouts, drafts, and settings. Backups are not password protected.</Body>
      <Body>Export opens the share sheet. Choose Save to Files, then choose a folder.</Body>
      <Action title="Export backup" disabled={busy || disabled} onPress={() => { void run(shareBackup); }} />
      <Action title="Choose backup to restore" secondary disabled={busy || disabled} onPress={() => { void run(chooseBackup); }} />
      {preview && <>
        <Body>Validated: {preview.name}</Body>
        <Body>Created {new Date(preview.backup.createdAt).toLocaleString()}. Contains {describeBackup(preview.backup)}.</Body>
        <Body>Restoring replaces all current data. It does not merge workouts.</Body>
        <Action title="Restore this backup…" disabled={busy || disabled} onPress={confirmRestore} />
        <Action title="Cancel restore" secondary disabled={busy} onPress={() => { setPreview(null); setMessage('Restore cancelled. Your current data is unchanged.'); }} />
      </>}
      {busy && <Message text="Working… Please keep Form open." />}
      {message !== '' && <Message text={message} />}
    </Card>
  );
}
