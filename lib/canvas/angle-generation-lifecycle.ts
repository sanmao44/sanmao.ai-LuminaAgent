export const CANVAS_ANGLE_OWNER_REMOVED = "canvas-angle-owner-removed";

/** Release only this run's busy key; an older run must not clear a newer one. */
export function releaseCanvasAngleGeneration(
  generationKey: string,
  controller: AbortController,
  controllers: Map<string, AbortController>,
  generationKeys: Set<string>,
): void {
  if (controllers.get(generationKey) === controller) {
    controllers.delete(generationKey);
    generationKeys.delete(generationKey);
  }
  for (const [key, activeController] of controllers) {
    if (activeController === controller) controllers.delete(key);
  }
}

/** Stop angle work owned by deleted nodes and release every key for that run. */
export function cancelDeletedCanvasAngleGenerations(
  nodeIds: Iterable<string>,
  controllers: Map<string, AbortController>,
  generationKeys: Set<string>,
): boolean {
  const cancelledControllers = new Set<AbortController>();
  for (const nodeId of nodeIds) {
    const controller = controllers.get(nodeId);
    if (controller) cancelledControllers.add(controller);
  }
  if (!cancelledControllers.size) return false;

  for (const controller of cancelledControllers) {
    controller.abort(CANVAS_ANGLE_OWNER_REMOVED);
  }
  for (const [key, controller] of controllers) {
    if (!cancelledControllers.has(controller)) continue;
    controllers.delete(key);
    generationKeys.delete(key);
  }
  return true;
}
