import { useMediaQuery, useMergedRef, useResizeObserver } from '@mantine/hooks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useReactFlow, useStore } from '@xyflow/react';
import { ChevronRight, ListTree, Pencil } from 'lucide-react';
import { Button, Modal, ModalBody } from '../../design-system';
import { nodeTypeLabel } from './nodePresentation';
import { nodeIcons, type CanvasNode } from './FlowNode';
import styles from './CompactCanvas.module.css';

// Keep the workflow toolbar and lower canvas controls outside fitted node bounds.
const desktopFit = {
  padding: { top: '82px', right: '24px', bottom: '162px', left: '24px' },
} as const;
export const compactFit = { padding: 0.12, minZoom: 0.01 };

export function useEditorLayout(
  editorRef: React.RefObject<HTMLDivElement | null>,
) {
  const [measureEditor, { width: editorWidth }] =
    useResizeObserver<HTMLDivElement>();
  const editorRootRef = useMergedRef(editorRef, measureEditor);
  const smallScreen = useMediaQuery(
    '(max-width: 600px), (max-height: 500px)',
    undefined,
    { getInitialValueInEffect: false },
  );
  const compactEditor = smallScreen || (editorWidth > 0 && editorWidth < 600);
  const compactHeader = compactEditor || (editorWidth > 0 && editorWidth < 900);
  const editorFitView = compactEditor ? compactFit : desktopFit;
  return {
    editorRootRef,
    editorWidth,
    compactEditor,
    compactHeader,
    editorFitView,
  };
}

/** Expand only the selected step's ancestors, leaving other groups alone. */
export function revealStep(
  nodes: CanvasNode[],
  step: CanvasNode,
  current: Set<string>,
) {
  const next = new Set(current);
  const parents = new Map(nodes.map((node) => [node.id, node.parentId]));
  let parent = step.parentId;
  while (parent) {
    next.delete(parent);
    parent = parents.get(parent);
  }
  return next;
}

function StepLabel({ step }: { step: CanvasNode }) {
  const { node } = step.data;
  const kind =
    node.kind === 'agent'
      ? 'Agent assignment'
      : nodeTypeLabel(
          node.kind,
          node.kind === 'input' && Boolean(node.humanInput),
        );
  return (
    <span className={styles.label}>
      <strong>{node.label || node.id}</strong>
      <small>{kind}</small>
    </span>
  );
}

/** Track both modes so entering a small viewport refits a desktop graph.
 * Keep the initial viewport when returning from a workflow reference. */
export function FitOnResize({ compact }: { compact: boolean }) {
  const flow = useReactFlow<CanvasNode>();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const previous = useRef({ width, height, compact });
  useEffect(() => {
    if (!width || !height) return;
    const last = previous.current;
    previous.current = { width, height, compact };
    if (!last.width || !last.height || !compact) return;
    if (!last.compact || last.width !== width) {
      void flow.fitView(compactFit);
    } else if (last.height !== height && Math.min(last.height, height) < 200) {
      // The selection row can take half of a landscape viewport. Preserve zoom.
      const viewport = flow.getViewport();
      void flow.setViewport({
        ...viewport,
        y: viewport.y + (height - last.height) / 2,
      });
    }
  }, [flow, width, height, compact]);
  return null;
}

/** Keep graph controls in a separate row, outside the pannable viewport. */
export function CompactCanvas({
  nodes,
  controls,
  onSelect,
  error,
}: {
  nodes: CanvasNode[];
  controls: ReactNode;
  onSelect: (node: CanvasNode) => void;
  error?: string;
}) {
  const [opened, setOpened] = useState(false);
  const flow = useReactFlow<CanvasNode>();
  const selected = nodes.filter((n) => n.selected && !n.hidden);
  const step = selected.length === 1 ? selected[0] : undefined;
  const edit = useRef<HTMLButtonElement>(null);

  function choose(node: CanvasNode) {
    onSelect(node);
    setOpened(false);
    // Let React Flow register any steps revealed by expanding their parents.
    requestAnimationFrame(() => {
      void flow.fitView({
        ...compactFit,
        nodes: [{ id: node.id }],
        maxZoom: 1,
      });
      edit.current?.focus({ preventScroll: true });
    });
  }
  return (
    <>
      <div className={styles.tools}>
        {controls}
        <Button onClick={() => setOpened(true)} aria-haspopup="dialog">
          <ListTree size={16} />
          {nodes.length} {nodes.length === 1 ? 'step' : 'steps'}
        </Button>
      </div>
      {step && (
        <div className={styles.selected}>
          <StepLabel step={step} />
          <Button ref={edit} onClick={() => step.data.onEdit?.()}>
            <Pencil size={16} /> Edit step
          </Button>
        </div>
      )}
      {error && (
        <div role="status" className={styles.error}>
          Before publishing: {error}
        </div>
      )}
      {opened && (
        <Modal title="Steps" onClose={() => setOpened(false)}>
          <ModalBody>
            <p className="hint">Choose a step to focus it on the canvas.</p>
            {nodes.map((n) => {
              const Icon = nodeIcons[n.data.node.kind];
              return (
                <button
                  key={n.id}
                  type="button"
                  aria-current={n.selected || undefined}
                  className={styles.step}
                  onClick={() => choose(n)}
                >
                  <Icon size={18} />
                  <StepLabel step={n} />
                  <ChevronRight size={16} />
                </button>
              );
            })}
          </ModalBody>
        </Modal>
      )}
    </>
  );
}
