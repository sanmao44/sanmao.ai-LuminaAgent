import type { CanvasDelta, CanvasRows } from '../contracts/canvas-collaboration';

const keys = ['nodes', 'edges', 'groups'] as const;
export function canvasDelta<T extends CanvasRows>(before: T, after: T): CanvasDelta<T> | undefined {
  const result: CanvasDelta<T> = {};
  for (const key of keys) {
    if (before[key] === after[key]) continue;
    const old = new Map(before[key].map(row => [row.id, row]));
    const put = after[key].filter(row => {
      const previous = old.get(row.id);
      old.delete(row.id);
      return row !== previous && JSON.stringify(row) !== JSON.stringify(previous);
    });
    if (put.length || old.size) Object.assign(result, { [key]: { put, remove: [...old.keys()] } });
  }
  return Object.keys(result).length ? result : undefined;
}

/** Update by id so a remote change never replaces the rest of a local draft. */
export function applyCanvasDelta<T extends CanvasRows>(doc: T, delta: CanvasDelta<T>): T {
  const next = { ...doc };
  for (const key of keys) {
    const patch = delta[key];
    if (!patch) continue;
    const rows = new Map(doc[key].map(row => [row.id, row]));
    for (const id of patch.remove) rows.delete(id);
    for (const row of patch.put) rows.set(row.id, row);
    Object.assign(next, { [key]: [...rows.values()] });
  }
  return next;
}

export function touchedRows<T extends CanvasRows>(delta: CanvasDelta<T>) {
  return keys.flatMap(key => {
    const patch = delta[key];
    return patch ? [...patch.remove, ...patch.put.map(row => row.id)].map(id => `${key}:${id}`) : [];
  });
}

/** A local undo must not remove a node another user now references. */
export function consistentCanvas(doc: CanvasRows) {
  const ids = new Set(doc.nodes.map(node => node.id));
  const endpoints = new Set([...ids, ...doc.groups.map(group => group.id)]);
  return doc.edges.every(edge => endpoints.has(edge.source) && endpoints.has(edge.target))
    && doc.groups.every(group => group.nodeIds.every(id => ids.has(id)));
}
