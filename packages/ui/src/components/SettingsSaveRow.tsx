import type { ReactNode } from 'react';
import { Group } from '../design-system';

export function SettingsSaveRow({ children }: { children: ReactNode }) {
  return (
    <Group gap="sm" justify="flex-end">
      {children}
    </Group>
  );
}
