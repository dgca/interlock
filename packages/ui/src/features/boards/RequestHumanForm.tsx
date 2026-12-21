import { useRef, useState } from 'react';
import type { HumanResponse, Json } from '@interlock/core';
import {
  Button,
  Group,
  NativeSelect,
  Stack,
  Textarea,
} from '../../design-system';
import type { api } from '../../lib/api';

type Detail = Awaited<ReturnType<typeof api.requests.get.query>>;
export type HumanDetail = Extract<Detail, { kind: 'human' }>;
export type HumanDraft = {
  choice?: string;
  comment?: string;
  text?: string;
  submission?: Extract<HumanResponse, { action: 'answer' }>;
};

type HumanFormProps = {
  detail: HumanDetail;
  draft: HumanDraft;
  change: (draft: Partial<HumanDraft>) => void;
  disabled: boolean;
  respond: (value: Json) => void;
};

export function HumanForm({
  detail,
  draft,
  change,
  disabled,
  respond,
}: HumanFormProps) {
  const choices = detail.answer.kind === 'choice' ? detail.answer.choices : [];
  const approve = choices.find(
    (choice) =>
      ['Approve', 'Approve the plan'].includes(choice.label) &&
      !choice.requireComment,
  );
  const revise = choices.find(
    (choice) =>
      ['Request changes', 'Answer questions or request changes'].includes(
        choice.label,
      ) && choice.requireComment,
  );
  const stop = choices.find(
    (choice) => choice.label === 'Stop this change' && !choice.requireComment,
  );
  if (approve && revise && choices.length === (stop ? 3 : 2))
    return (
      <ReviewForm
        approve={approve}
        revise={revise}
        stop={stop}
        draft={draft}
        change={change}
        disabled={disabled}
        respond={respond}
      />
    );
  const selected = choices.find((choice) => choice.value === draft.choice);
  const choiceValue = (value: string) => ({
    choice: value,
    ...(draft.comment?.trim() ? { comment: draft.comment } : {}),
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (detail.answer.kind === 'text' && draft.text?.trim())
          respond(draft.text);
        else if (
          selected &&
          (!selected.requireComment || draft.comment?.trim())
        )
          respond(choiceValue(selected.value));
      }}
    >
      <Stack gap="sm">
        {detail.answer.kind === 'text' && (
          <Textarea
            label="Answer"
            required
            autosize
            minRows={3}
            maxRows={12}
            disabled={disabled}
            maxLength={20000}
            value={draft.text ?? ''}
            onChange={(event) => change({ text: event.currentTarget.value })}
          />
        )}
        {detail.answer.kind === 'choice' && (
          <NativeSelect
            label="Answer"
            required
            disabled={disabled}
            value={draft.choice ?? ''}
            onChange={(event) => change({ choice: event.currentTarget.value })}
            data={[
              { value: '', label: 'Choose an answer' },
              ...choices.map((choice) => ({
                value: choice.value,
                label: choice.label,
              })),
            ]}
          />
        )}
        {selected && (
          <Textarea
            label="Comment"
            required={selected.requireComment}
            disabled={disabled}
            autosize
            minRows={3}
            maxRows={12}
            maxLength={20000}
            value={draft.comment ?? ''}
            onChange={(event) => change({ comment: event.currentTarget.value })}
          />
        )}
        <Group justify="flex-end">
          <Button
            type="submit"
            variant="primary"
            disabled={
              disabled ||
              (detail.answer.kind === 'text'
                ? !draft.text?.trim()
                : !selected ||
                  Boolean(selected.requireComment && !draft.comment?.trim()))
            }
          >
            Submit answer
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

type Choice = { value: string; label: string };
function ReviewForm({
  approve,
  revise,
  stop,
  draft,
  change,
  disabled,
  respond,
}: Omit<HumanFormProps, 'detail'> & {
  approve: Choice;
  revise: Choice;
  stop?: Choice;
}) {
  const feedback = useRef<HTMLTextAreaElement>(null);
  const [invalid, setInvalid] = useState(false);
  const [stopping, setStopping] = useState(false);
  const comment = draft.comment ?? '';
  const requestChanges = () => {
    if (!comment.trim()) {
      setInvalid(true);
      feedback.current?.focus();
      feedback.current?.scrollIntoView?.({ block: 'center' });
      return;
    }
    respond({ choice: revise.value, comment });
  };
  return (
    <Stack gap="md">
      <Textarea
        ref={feedback}
        label="Feedback"
        description="Required to request changes"
        placeholder="What should the agent change?"
        disabled={disabled}
        autosize
        minRows={3}
        maxRows={12}
        maxLength={20000}
        value={comment}
        error={invalid ? 'Describe what the agent should change.' : undefined}
        onChange={(event) => {
          setInvalid(false);
          change({ comment: event.currentTarget.value });
        }}
      />
      {stop && stopping ? (
        <Group justify="space-between">
          <strong>{stop.label}?</strong>
          <Group gap="xs">
            <Button disabled={disabled} onClick={() => setStopping(false)}>
              Keep reviewing
            </Button>
            <Button
              variant="danger"
              disabled={disabled}
              onClick={() =>
                respond({
                  choice: stop.value,
                  ...(comment.trim() ? { comment } : {}),
                })
              }
            >
              {stop.label}
            </Button>
          </Group>
        </Group>
      ) : (
        <Group gap="xs">
          {stop && (
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() => setStopping(true)}
            >
              {stop.label}…
            </Button>
          )}
          <Group gap="xs" ml="auto" justify="flex-end">
            <Button disabled={disabled} onClick={requestChanges}>
              Request changes
            </Button>
            <Button
              variant="primary"
              disabled={disabled}
              onClick={() =>
                respond({
                  choice: approve.value,
                  ...(comment.trim() ? { comment } : {}),
                })
              }
            >
              {approve.label}
            </Button>
          </Group>
        </Group>
      )}
    </Stack>
  );
}
