import { useId, useCallback, useState, type RefObject } from 'react';
import { Button, VisuallyHidden } from '../../design-system';

export function RoutineToggle({
  shown,
  hiddenCount,
  onChange,
  description,
  fallbackFocus,
}: {
  shown: boolean;
  hiddenCount: number | undefined;
  onChange: (shown: boolean) => void;
  description?: string;
  fallbackFocus: RefObject<HTMLButtonElement | null>;
}) {
  const descriptionId = useId();
  const restoreFocus = useCallback(
    (trigger: HTMLButtonElement | null) => {
      if (!trigger) return;
      return () => {
        if (document.activeElement === trigger)
          fallbackFocus.current?.focus({ preventScroll: true });
      };
    },
    [fallbackFocus],
  );
  // When hiding after a reload the count is unknown until the new read finishes.
  const [focused, setFocused] = useState(false);
  const visible =
    shown || (hiddenCount === undefined ? focused : hiddenCount > 0);
  if (!visible) return null;
  return (
    <>
      <Button
        ref={restoreFocus}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        variant="secondary"
        aria-pressed={shown}
        title={description}
        aria-describedby={description ? descriptionId : undefined}
        onClick={() => onChange(!shown)}
      >
        {shown
          ? 'Hide routine'
          : hiddenCount === undefined
            ? 'Show routine'
            : `Show routine (${hiddenCount})`}
      </Button>
      {description && (
        <VisuallyHidden id={descriptionId}>{description}</VisuallyHidden>
      )}
    </>
  );
}
