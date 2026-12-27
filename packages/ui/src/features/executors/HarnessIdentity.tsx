import { Laptop, Cpu } from 'lucide-react';
import { RunnerIdentityDetails } from './RunnerProfileDetails';
import {
  harnessLabel,
  isRunnerProfile,
  isPrimaryHarness,
  runnerClientInfo,
  runnerHarnessLabel,
  type HarnessProfile,
} from './harnessProfiles';
import codex from './icons/openai-icon.svg';
import claude from './icons/claude.svg';
import pi from './icons/pi-code.svg';
import styles from './Harnesses.module.css';

const icons = { codex, 'claude-code': claude, pi };

export function HarnessIdentity({ profile }: { profile: HarnessProfile }) {
  const label = harnessLabel(profile);
  const isRunner = isRunnerProfile(profile);
  const client = isRunner ? runnerClientInfo(profile) : undefined;
  return (
    <div className={styles.profileIdentity}>
      <span className={styles.logo} data-harness={profile.harness}>
        {isRunner ? (
          <Laptop size={21} className={styles.runnerIcon} />
        ) : profile.harness === 'custom' ? (
          <Cpu size={21} className={styles.customIcon} />
        ) : (
          <img src={icons[profile.harness]} alt="" width="23" height="23" />
        )}
      </span>
      <div className={styles.identity}>
        <strong>{label}</strong>
        {isRunner ? (
          <>
            <RunnerIdentityDetails client={client} />
            <p>
              {client?.runFolders
                ? 'Shared run folders supported'
                : 'Run folders on engine host only'}
            </p>
          </>
        ) : (
          <p>
            {profile.harness === 'custom'
              ? `Custom integration · ${profile.mode === 'launcher' ? 'Delegated launcher' : 'Direct turn'}${profile.transport === 'http' ? ' over HTTP' : profile.transport === 'pull' ? ' polled by a client' : ' over subprocess'}`
              : isPrimaryHarness(profile)
                ? profile.enabled
                  ? 'Local installation'
                  : profile.detection.status === 'detected'
                    ? 'Installed on this computer'
                    : profile.detection.status === 'missing'
                      ? 'Not installed'
                      : 'Unavailable'
                : [`${runnerHarnessLabel(profile.harness)} profile`, profile.id]
                    .filter(Boolean)
                    .join(' · ')}
          </p>
        )}
      </div>
    </div>
  );
}
