import { Laptop, Cpu, Terminal } from 'lucide-react';
import { RunnerIdentityDetails } from './RunnerProfileDetails';
import {
  harnessLabel,
  isRunnerProfile,
  isPrimaryHarness,
  runnerClientInfo,
  runnerHarnessLabel,
  type HarnessProfile,
} from './harnessProfiles';
import styles from './Harnesses.module.css';

export function HarnessIdentity({ profile }: { profile: HarnessProfile }) {
  const label = harnessLabel(profile);
  const isRunner = isRunnerProfile(profile);
  const client = isRunner ? runnerClientInfo(profile) : undefined;
  return (
    <div className={styles.profileIdentity}>
      {isRunner ? (
        <Laptop size={21} className={styles.runnerIcon} />
      ) : profile.harness === 'custom' ? (
        <Cpu size={21} className={styles.customIcon} />
      ) : (
        <Terminal size={21} className={styles.icon} />
      )}
      <div className={styles.identity}>
        <strong>{label}</strong>
        {isRunner ? (
          <RunnerIdentityDetails client={client} />
        ) : (
          <p>
            {profile.harness === 'custom'
              ? `Custom integration · ${profile.mode === 'launcher' ? 'Delegated launcher' : 'Direct turn'}${profile.transport === 'http' ? ' over HTTP' : profile.transport === 'pull' ? ' polled by a client' : ' over subprocess'}`
              : isPrimaryHarness(profile)
                ? 'Local executable'
                : [
                    `${runnerHarnessLabel(profile.harness)} profile`,
                    profile.id,
                    profile.model,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
          </p>
        )}
      </div>
    </div>
  );
}
