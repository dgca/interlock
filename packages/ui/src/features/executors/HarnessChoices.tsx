import { Check, ChevronDown } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import type { ExecutorModels, ExecutorProfile } from '@interlock/core';
import { InputBase, Menu } from '../../design-system';
import {
  defaultOptionLabel,
  knownPermissions,
  permissionLabels,
  permissionOptions,
} from './permissions';
import { harnessLabel, type HarnessProfile } from './harnessProfiles';
import type { api } from '../../lib/api';
import styles from './Harnesses.module.css';

type Settings = Awaited<ReturnType<typeof api.executors.settings.query>>;
type ChoiceProps = {
  profile: HarnessProfile;
  busy: boolean;
  save: (patch: Partial<ExecutorProfile>) => void;
};

function Choices({
  name,
  label,
  value,
  suffix,
  disabled,
  onOpen,
  children,
  width,
  caption,
}: {
  name: string;
  label: string;
  value: string;
  suffix?: string;
  disabled: boolean;
  onOpen?: () => void;
  children: ReactNode;
  width: number;
  caption?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Menu
      position="bottom-start"
      width={`min(${width}px, calc(100vw - 24px))`}
      middlewares={{ flip: true, shift: { padding: 12, crossAxis: true } }}
      onOpen={onOpen}
      disabled={disabled}
      loop
      returnFocus={false}
      onClose={() => trigger.current?.focus({ preventScroll: true })}
    >
      <Menu.Target>
        <InputBase
          ref={trigger}
          component="button"
          type="button"
          pointer
          aria-label={[
            `${name} for ${label}`,
            caption,
            value,
            suffix && `· ${suffix}`,
          ]
            .filter(Boolean)
            .join(' ')}
          aria-disabled={disabled}
          rightSection={<ChevronDown size={15} />}
          rightSectionPointerEvents="none"
          classNames={{ root: styles.choiceRoot, input: styles.choice }}
        >
          {caption && <span className={styles.caption}>{caption} </span>}
          <span className={styles.value}>
            {value}
            {suffix && <span className={styles.origin}> · {suffix}</span>}
          </span>
        </InputBase>
      </Menu.Target>
      <Menu.Dropdown className={styles.choices}>{children}</Menu.Dropdown>
    </Menu>
  );
}

function Option({
  selected,
  children,
  choose,
  description,
}: {
  selected: boolean;
  children: ReactNode;
  choose: () => void;
  description?: string;
}) {
  return (
    <Menu.Item
      aria-current={selected || undefined}
      rightSection={
        selected ? <Check size={16} color="var(--accent-text)" /> : undefined
      }
      onClick={() => {
        if (!selected) choose();
      }}
    >
      {children}
      {description && <span className={styles.description}>{description}</span>}
    </Menu.Item>
  );
}

export function PermissionChoice({
  profile,
  busy,
  settings,
  save,
}: ChoiceProps & { settings?: Settings }) {
  const effective = knownPermissions(profile, settings)?.permissions;
  const descriptions = {
    'read-only': 'Inspect files without editing them.',
    standard:
      profile.harness === 'pi'
        ? 'Ask before running commands, editing files or using other tools.'
        : 'Ask for approval when needed.',
    'full-access': 'Edit files and run commands without routine approval.',
  };
  return (
    <Choices
      name="Permissions"
      label={harnessLabel(profile)}
      disabled={busy}
      width={360}
      caption="Permissions"
      value={effective ? permissionLabels[effective] : 'Use default'}
      suffix={
        effective ? (profile.permissions ? 'Override' : 'Inherited') : undefined
      }
    >
      <Option
        selected={!profile.permissions}
        choose={() => save({ permissions: undefined })}
        description="Follows changes in Execution settings."
      >
        {defaultOptionLabel(settings)}
      </Option>
      <Menu.Divider />
      {permissionOptions.map(({ value, label }) => (
        <Option
          key={value}
          selected={profile.permissions === value}
          choose={() => save({ permissions: value })}
          description={descriptions[value]}
        >
          {label}
        </Option>
      ))}
      {profile.harness === 'custom' && (
        <Menu.Label>The integration enforces these permissions.</Menu.Label>
      )}
    </Choices>
  );
}

export function modelChange(
  profile: ExecutorProfile,
  model?: string,
  catalog?: ExecutorModels,
) {
  if (profile.model === model) return {};
  const levels = catalog?.models.find((m) => m.id === model)?.effortLevels;
  return {
    model,
    effort:
      profile.effort && levels?.includes(profile.effort)
        ? profile.effort
        : undefined,
  };
}

const effortLabel = (level: string) =>
  level.charAt(0).toUpperCase() + level.slice(1);

export function ModelChoices({
  profile,
  busy,
  save,
  catalog,
  loading,
  load,
  manual,
}: ChoiceProps & {
  catalog?: ExecutorModels;
  loading: boolean;
  load: (refresh?: boolean) => void;
  manual: () => void;
}) {
  const label = harnessLabel(profile);
  const native = profile.harness !== 'custom';
  const models = catalog?.models ?? [];
  const current = models.find((m) => m.id === profile.model);
  const levels = current?.effortLevels;
  const fallback = native ? 'Use CLI default' : 'Use default';
  const problem = !native
    ? 'Enter a model ID for this integration.'
    : catalog?.status === 'unavailable'
      ? catalog.message || 'Couldn’t load models.'
      : catalog?.truncated
        ? 'Only some models are shown.'
        : catalog && !models.length
          ? 'No models found.'
          : undefined;
  return (
    <div className={styles.models}>
      <Choices
        name="Model"
        label={label}
        width={290}
        disabled={busy}
        value={current?.name || profile.model || fallback}
        suffix={
          !levels?.length && profile.effort
            ? effortLabel(profile.effort)
            : undefined
        }
        onOpen={() => {
          if (native && !catalog && !loading) load();
        }}
      >
        <Option
          selected={!profile.model}
          choose={() => save(modelChange(profile))}
        >
          {fallback}
        </Option>
        {models.length > 0 && <Menu.Divider />}
        {models.map((m) => (
          <Option
            key={m.id}
            selected={profile.model === m.id}
            choose={() => save(modelChange(profile, m.id, catalog))}
            description={
              models.some((other) => other.id !== m.id && other.name === m.name)
                ? m.id
                : undefined
            }
          >
            {m.name || m.id}
          </Option>
        ))}
        {profile.model && !current && (
          <Menu.Label>Saved · {profile.model}</Menu.Label>
        )}
        {loading ? (
          <Menu.Label>Loading models…</Menu.Label>
        ) : (
          problem && (
            <>
              <Menu.Divider />
              <Menu.Label>{problem}</Menu.Label>
              {native && (
                <Menu.Item closeMenuOnClick={false} onClick={() => load(true)}>
                  Refresh
                </Menu.Item>
              )}
              <Menu.Item onClick={manual}>Enter model ID…</Menu.Item>
            </>
          )
        )}
      </Choices>
      {!!levels?.length && (
        <Choices
          name="Effort"
          label={label}
          disabled={busy}
          width={158}
          value={profile.effort ? effortLabel(profile.effort) : 'Default'}
        >
          <Option
            selected={!profile.effort}
            choose={() => save({ effort: undefined })}
          >
            Default
          </Option>
          <Menu.Divider />
          {levels.map((level) => (
            <Option
              key={level}
              selected={profile.effort === level}
              choose={() => save({ effort: level })}
            >
              {effortLabel(level)}
            </Option>
          ))}
        </Choices>
      )}
    </div>
  );
}
