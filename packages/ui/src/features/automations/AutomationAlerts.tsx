import { ChevronRight, Zap } from 'lucide-react';
import { Anchor, Badge, Button, Group, Text } from '../../design-system';

import { useEffect, useState } from 'react';
import { Link } from 'react-router';

import { errorMessage } from '../../lib/api';
import { trpc, useQuery } from '../../lib/query';
import { paths } from '../../routes/paths';
import classes from './Automations.module.css';

export function AutomationAlerts({
  workflowId,
  onCount,
}: {
  workflowId?: string;
  onCount?: (count: number) => void;
}) {
  const [offset, setOffset] = useState(0);
  const result = useQuery(
    trpc.triggers.attention.queryOptions({ workflowId, offset }),
  );
  const page = result.data;
  const error = result.error ? errorMessage(result.error) : '';
  useEffect(() => {
    if (!page) return;
    if (offset > 0 && offset >= page.total) {
      setOffset(Math.max(0, Math.floor((page.total - 1) / 20) * 20));
      return;
    }
    onCount?.(page.total);
  }, [page, offset, onCount]);
  if (error && !page?.total)
    return (
      <Text role="alert" c="red">
        Could not load automation alerts. {error}
      </Text>
    );
  if (!page?.total) return null;
  return (
    <section aria-label="Automation alerts" className={classes.alerts}>
      {error && (
        <Text role="alert" c="red">
          Could not refresh automation alerts. {error}
        </Text>
      )}
      <Text component="h2" fw={600} size="lg">
        Automation alerts{' '}
        <Text component="span" c="dimmed" size="sm">
          {page.total}
        </Text>
      </Text>
      {page.items.map((item) => (
        <div key={item.triggerId} className={classes.alertRow}>
          <Zap size={20} aria-hidden="true" />
          <div>
            <Group gap="sm" mb={4}>
              <Text fw={500}>{item.name}</Text>
              <Badge color="yellow" variant="light">
                {item.kind === 'automatic_pause'
                  ? 'Auto-paused'
                  : 'Schedule lag'}
              </Badge>
            </Group>
            <Text size="sm" c="dimmed">
              {item.reason}
            </Text>
          </div>
          <Anchor
            component={Link}
            size="sm"
            aria-label={`Inspect automation ${item.name}`}
            to={paths.workflowSchedule(item.workflowId, item.triggerId)}
          >
            Inspect automation <ChevronRight size={16} aria-hidden="true" />
          </Anchor>
        </div>
      ))}
      {(offset > 0 || page.nextOffset !== null) && (
        <Group>
          {offset > 0 && (
            <Button
              variant="ghost"
              onClick={() => setOffset((n) => Math.max(0, n - 20))}
            >
              Previous automation alerts
            </Button>
          )}
          {page.nextOffset !== null && (
            <Button variant="ghost" onClick={() => setOffset(page.nextOffset!)}>
              More automation alerts
            </Button>
          )}
        </Group>
      )}
    </section>
  );
}
