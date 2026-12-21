import { Check, Copy, Terminal } from 'lucide-react';
import type { ExecutorRequest } from '@interlock/core';
import { Button, CopyButton, Group } from '../../design-system';
import classes from './Boards.module.css';

// Never infer command boundaries from shell text, reasons or user-provided paths.
// Older requests and compound approvals retain the entire native description.
export function RequestAction({ request }: { request: ExecutorRequest }) {
  const { detail, commandLength } = request;
  const structured =
    commandLength !== undefined &&
    Number.isInteger(commandLength) &&
    commandLength > 0 &&
    commandLength < detail.length &&
    detail.slice(0, -commandLength).endsWith('\n\n');
  const value = structured ? detail.slice(-commandLength) : detail;
  const metadata = structured ? detail.slice(0, -commandLength - 2) : '';
  return (
    <>
      <section className={`${classes.evidence} ${classes.requestCommand}`}>
        <Group gap="xs" className={classes.evidenceHeader}>
          <Terminal size={16} aria-hidden="true" />
          <h3>{structured ? 'Command' : 'Requested action'}</h3>
          <CopyButton value={value}>
            {({ copied, copy }) => (
              <Button ml="auto" variant="ghost" onClick={copy}>
                {copied ? <Check size={16} /> : <Copy size={16} />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            )}
          </CopyButton>
        </Group>
        <pre tabIndex={0} aria-label="Permission request details">
          {value}
        </pre>
      </section>
      {metadata && <CommandContext text={metadata} />}
    </>
  );
}

// Only format simple, single-line fields. Keep reasons and any unfamiliar
// native details verbatim, including line breaks and punctuation.
function CommandContext({ text }: { text: string }) {
  const fields =
    /^(?:Action: command\n\n)?Working directory: ([^\r\n]+)(?:\n\nEnvironment: ([^\r\n]+))?$/.exec(
      text,
    );
  if (!fields) return <div className={classes.commandContext}>{text}</div>;
  const [, directory, environment] = fields;
  return (
    <dl className={`${classes.policyMeta} ${classes.commandMeta}`}>
      <div>
        <dt>Working directory</dt>
        <dd>
          <code>{directory}</code>
        </dd>
      </div>
      {environment && (
        <div>
          <dt>Environment</dt>
          <dd>{environment}</dd>
        </div>
      )}
    </dl>
  );
}
