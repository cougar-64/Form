import { useState } from 'react';
import { Screen } from '../ui/Screen';
import { WeightPreference } from '../ui/WeightPreference';
import { BackupControls } from '../ui/BackupControls';

export default function Settings() {
  const [backupBusy, setBackupBusy] = useState(false);
  const [preferenceBusy, setPreferenceBusy] = useState(false);
  const [restored, setRestored] = useState(false);
  return (
    <Screen title="Settings" subtitle="Your preferences and local data.">
      {!restored && <WeightPreference disabled={backupBusy} onBusyChange={setPreferenceBusy} />}
      <BackupControls disabled={preferenceBusy} onBusyChange={setBackupBusy} onRestored={() => setRestored(true)} />
    </Screen>
  );
}
