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

export function HumanForm({
  detail,
  draft,
  change,
  disabled,
  respond,
}: {
  detail: HumanDetail;
  draft: HumanDraft;
  change: (draft: Partial<HumanDraft>) => void;
  disabled: boolean;
  respond: (value: Json) => void;
}) {
  const choices = detail.answer.kind === 'choice' ? detail.answer.choices : [];
  const review =
    choices.length === 2 &&
    choices.some(
      (choice) => choice.label === 'Approve' && !choice.requireComment,
    ) &&
    choices.some(
      (choice) => choice.label === 'Request changes' && choice.requireComment,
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
        {detail.answer.kind === 'choice' && !review && (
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
            label={review ? 'What needs to change?' : 'Comment'}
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
          {review && !selected ? (
            <>
              <Button
                type="button"
                disabled={disabled}
                onClick={() =>
                  change({
                    choice: choices.find((choice) => choice.requireComment)
                      ?.value,
                  })
                }
              >
                Request changes
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={disabled}
                onClick={() =>
                  respond({
                    choice: choices.find((choice) => !choice.requireComment)!
                      .value,
                  })
                }
              >
                Approve
              </Button>
            </>
          ) : (
            <>
              {review && (
                <Button
                  type="button"
                  disabled={disabled}
                  onClick={() => change({ choice: undefined })}
                >
                  Cancel
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                disabled={
                  disabled ||
                  (detail.answer.kind === 'text'
                    ? !draft.text?.trim()
                    : !selected ||
                      Boolean(
                        selected.requireComment && !draft.comment?.trim(),
                      ))
                }
              >
                {review ? 'Request changes' : 'Submit answer'}
              </Button>
            </>
          )}
        </Group>
      </Stack>
    </form>
  );
}
