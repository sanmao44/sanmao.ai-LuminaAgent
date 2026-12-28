import {
  canvasBoundsIntersect,
  canvasViewportWorldBounds,
  type CanvasViewportBounds,
} from "./viewport";
import { groupBounds, nodeSize } from "./model";
import type { CanvasDocument, CanvasGroup, CanvasNode } from "./types";

export type CanvasVisibilityStage = { width: number; height: number };

/**
 * Project only cards that can contribute pixels to the current viewport.
 * Actively dragged cards are retained when they cross the overscan boundary
 * so pointer gestures never lose their target. Selection itself never expands
 * the DOM projection, because a marquee can select many off-screen media cards.
 */
export function visibleCanvasNodeProjection(
  document: CanvasDocument,
  nodes: readonly CanvasNode[],
  stage: CanvasVisibilityStage,
  draggingNodeIds: ReadonlySet<string>,
  overscan = 560,
): CanvasNode[] {
  const viewport = canvasViewportWorldBounds(document.camera, stage, overscan);
  return nodes.filter((node) =>
    draggingNodeIds.has(node.id) ||
    canvasBoundsIntersect(
      { x: node.x, y: node.y, ...nodeSize(node) },
      viewport,
    ),
  );
}

export function visibleCanvasGroupProjection(
  document: CanvasDocument,
  groups: readonly CanvasGroup[],
  stage: CanvasVisibilityStage,
  draggingNodeIds: ReadonlySet<string>,
  overscan = 560,
): CanvasGroup[] {
  const viewport = canvasViewportWorldBounds(document.camera, stage, overscan);
  return groups.filter((group) =>
    group.nodeIds.some((id) => draggingNodeIds.has(id)) ||
    canvasBoundsIntersect({
      ...groupBounds(document, group.id),
    }, viewport),
  );
}

/** Shared pure predicate for group layers and future spatial indexes. */
export function isCanvasEntityVisible(
  bounds: CanvasViewportBounds,
  viewport: CanvasViewportBounds,
): boolean {
  return canvasBoundsIntersect(bounds, viewport);
}
