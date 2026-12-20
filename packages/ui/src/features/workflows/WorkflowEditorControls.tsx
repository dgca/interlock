import styles from './WorkflowEditor.module.css';
import {
  Check,
  ChevronDown,
  Redo2,
  Undo2,
  Save,
  Upload,
  Plus,
} from 'lucide-react';
import { Button, Menu, SegmentedControl } from '../../design-system';
import {
  workflowSection,
  type WorkflowSection,
  type sectionTabs,
} from './workflowListConfig';

export function WorkflowSectionMenu({
  items,
  value,
  onChange,
}: {
  items: ReturnType<typeof sectionTabs>;
  value: WorkflowSection;
  onChange?: (value: WorkflowSection) => void;
}) {
  const label = items.find((item) => item.value === value)?.label ?? 'Editor';
  return (
    <Menu position="bottom-start" width={250}>
      <Menu.Target>
        <Button
          aria-label={`Workflow sections: ${label}`}
          rightSection={<ChevronDown size={14} />}
        >
          {label}
        </Button>
      </Menu.Target>
      <Menu.Dropdown mah="calc(100dvh - 24px)" style={{ overflowY: 'auto' }}>
        {items.map((item) => (
          <Menu.Item
            key={item.value}
            mih={44}
            aria-current={item.value === value ? 'page' : undefined}
            rightSection={
              item.value === value ? <Check size={16} /> : undefined
            }
            onClick={() => {
              if (item.value !== value) onChange?.(workflowSection(item.value));
            }}
          >
            {item.label}
            {item.count !== undefined && ` · ${item.count}`}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

export function WorkflowHistoryButtons({
  canUndo,
  canRedo,
  travel,
  rawEdited,
}: {
  canUndo: boolean;
  canRedo: boolean;
  travel: (direction: 'undo' | 'redo') => void;
  rawEdited: boolean;
}) {
  return (
    <>
      <Button
        variant="ghost"
        disabled={!canUndo}
        aria-label="Undo"
        onClick={() => travel('undo')}
        title={
          rawEdited
            ? 'Save or discard raw changes before undoing workflow edits'
            : 'Undo (Ctrl/Command+Z)'
        }
      >
        <Undo2 />
      </Button>
      <Button
        variant="ghost"
        disabled={!canRedo}
        aria-label="Redo"
        onClick={() => travel('redo')}
        title={
          rawEdited
            ? 'Save or discard raw changes before redoing workflow edits'
            : 'Redo (Ctrl/Command+Shift+Z)'
        }
      >
        <Redo2 />
      </Button>
    </>
  );
}

export function WorkflowDraftActions({
  compact,
  narrow,
  visual,
  saving,
  checkPublication,
  saveDisabled,
  reviewDisabled,
  onSave,
  onReview,
}: {
  compact: boolean;
  narrow: boolean;
  visual: boolean;
  saving: boolean;
  checkPublication: boolean;
  saveDisabled: boolean;
  reviewDisabled: boolean;
  onSave: () => void;
  onReview: () => void;
}) {
  const saveLabel = saving ? 'Saving…' : 'Save draft';
  const reviewLabel = checkPublication
    ? 'Check published version'
    : 'Review & publish';
  return (
    <>
      {visual && (
        <Button
          className={styles.headerAction}
          aria-label={saveLabel}
          title={saveLabel}
          onClick={onSave}
          disabled={saveDisabled}
        >
          <Save />
          <span>{compact && !saving ? 'Save' : saveLabel}</span>
        </Button>
      )}
      <Button
        className={styles.headerAction}
        aria-label={reviewLabel}
        title={reviewLabel}
        disabled={reviewDisabled}
        onClick={onReview}
      >
        <Upload />
        <span>{narrow && !checkPublication ? 'Review' : reviewLabel}</span>
      </Button>
    </>
  );
}

export function WorkflowCanvasToolbar({
  view,
  busy,
  rawEdited,
  rawInvalid,
  onChange,
  onAdd,
  onFormat,
}: {
  view: 'visual' | 'raw';
  busy: boolean;
  rawEdited: boolean;
  rawInvalid: boolean;
  onChange: (view: 'visual' | 'raw') => void;
  onAdd: () => void;
  onFormat: () => void;
}) {
  return (
    <div className={styles.canvasToolbar}>
      <SegmentedControl
        aria-label="Workflow view"
        value={view}
        disabled={busy}
        title={
          rawEdited
            ? 'Save or discard raw changes before returning to Visual'
            : undefined
        }
        onChange={(next) => onChange(next === 'raw' ? 'raw' : 'visual')}
        data={[
          { value: 'visual', label: 'Visual', disabled: rawEdited },
          { value: 'raw', label: 'Raw' },
        ]}
      />
      {view === 'visual' ? (
        <Button onClick={onAdd}>
          <Plus />
          Add node
        </Button>
      ) : (
        <Button disabled={rawInvalid || busy} onClick={onFormat}>
          Format JSON
        </Button>
      )}
    </div>
  );
}
