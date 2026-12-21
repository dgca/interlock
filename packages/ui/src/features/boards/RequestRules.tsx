import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button, Group } from '../../design-system';
import classes from './Boards.module.css';

// Only group familiar command patterns. Keep arbitrary commands and tools visible.
function groupFor(pattern: string) {
  if (
    /^git (status|diff|log|show|blame|rev-parse|ls-files|merge-base|branch --show-current)( \*)?$/.test(
      pattern,
    )
  )
    return 'Git inspection';
  if (/^git (add|commit)( \*)?$/.test(pattern)) return 'Git changes';
  if (/^(ls|pwd|cat|head|tail|wc|rg|grep|find)( \*)?$/.test(pattern))
    return 'File and directory commands';
  return 'Other commands';
}

export function RequestRules({ rules }: { rules: string[] }) {
  const [expanded, setExpanded] = useState<string[]>([
    'Git changes',
    'Other commands',
  ]);
  const groups = new Map<string, string[]>();
  const other: string[] = [];
  for (const rule of rules) {
    if (!rule.startsWith('Run: ')) {
      other.push(rule);
      continue;
    }
    const pattern = rule.slice(5);
    const key = groupFor(pattern);
    const group = groups.get(key) ?? [];
    group.push(pattern);
    groups.set(key, group);
  }
  const all = [...groups.keys()].every((key) => expanded.includes(key));
  return (
    <section className={classes.evidence}>
      <Group gap="xs" className={classes.evidenceHeader}>
        <ShieldCheck size={16} aria-hidden="true" />
        <h3>Allowed actions</h3>
        {groups.size > 0 && (
          <Button
            variant="ghost"
            ml="auto"
            aria-expanded={all}
            onClick={() => setExpanded(all ? [] : [...groups.keys()])}
          >
            {all ? 'Collapse commands' : 'Show all commands'}
          </Button>
        )}
      </Group>
      {other.length > 0 && (
        <ul className={classes.policyList}>
          {other.map((rule, i) => (
            <li key={i}>{rule}</li>
          ))}
        </ul>
      )}
      {[...groups].map(([key, patterns]) => {
        const open = expanded.includes(key);
        return (
          <details
            key={key}
            className={classes.ruleGroup}
            open={open}
            onToggle={(event) => {
              const show = event.currentTarget.open;
              setExpanded((prev) =>
                prev.includes(key) === show
                  ? prev
                  : show
                    ? [...prev, key]
                    : prev.filter((k) => k !== key),
              );
            }}
          >
            <summary>
              {key}
              <span>
                {patterns.length}{' '}
                {patterns.length === 1 ? 'command' : 'commands'}
              </span>
            </summary>
            <Group gap={6} className={classes.rulePatterns}>
              {patterns.map((pattern, i) => (
                <code key={i}>{pattern}</code>
              ))}
            </Group>
          </details>
        );
      })}
    </section>
  );
}
