import { Button, Modal, ModalBody, ModalFooter, Text } from '../design-system';

export function DiscardChangesDialog({
  onKeepEditing,
  onDiscard,
  discardLabel = 'Discard changes',
  busy = false,
  returnFocusTo,
}: {
  onKeepEditing: () => void;
  onDiscard: () => void;
  discardLabel?: string;
  busy?: boolean;
  returnFocusTo?: () => HTMLElement | null;
}) {
  return (
    <Modal
      title="Discard unsaved changes?"
      onClose={onKeepEditing}
      busy={busy}
      returnFocusTo={returnFocusTo}
    >
      <ModalBody>
        <Text data-settings-discard>
          You have changes that have not been saved.
        </Text>
      </ModalBody>
      <ModalFooter>
        <Button
          variant="secondary"
          data-autofocus
          disabled={busy}
          onClick={onKeepEditing}
        >
          Keep editing
        </Button>
        <Button variant="danger" disabled={busy} onClick={onDiscard}>
          {discardLabel}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
