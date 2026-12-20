import type { Rect } from '@xyflow/react';
import styles from './CanvasNavigation.module.css';

const zoomKeys = ['Meta', 'Control'];
const panButtons = [1];

export function canvasNavigation(areaZoomActive: boolean) {
  return {
    panOnScroll: !areaZoomActive,
    zoomOnScroll: !areaZoomActive,
    zoomOnPinch: !areaZoomActive,
    zoomActivationKeyCode: zoomKeys,
    panActivationKeyCode: areaZoomActive ? null : 'Space',
    panOnDrag: areaZoomActive ? false : panButtons,
    zoomOnDoubleClick: false,
    fitView: true,
    fitViewOptions: { padding: 0.22 },
    minZoom: 0.25,
    maxZoom: 1.5,
  };
}

export function CanvasZoomBox({ box }: { box: Rect | null }) {
  return box ? (
    <div
      aria-hidden="true"
      className={styles.zoomBox}
      style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
    />
  ) : null;
}

export function nodeFocusTarget(
  editor: HTMLElement | null,
  id: string,
  parallelBranchId?: string,
) {
  const card = Array.from(
    editor?.querySelectorAll<HTMLElement>('.react-flow__node[data-id]') ?? [],
  ).find((element) => element.dataset.id === id);
  if (parallelBranchId) {
    const lane = Array.from(
      card?.querySelectorAll<HTMLElement>('[data-parallel-lane]') ?? [],
    ).find((element) => element.dataset.parallelLane === parallelBranchId);
    return lane?.querySelector('button') ?? card ?? null;
  }
  return (
    card?.querySelector<HTMLElement>(
      'button[aria-label^="Edit "], button.nodrag',
    ) ??
    card ??
    null
  );
}
