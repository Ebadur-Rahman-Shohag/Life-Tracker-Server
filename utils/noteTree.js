/**
 * Nested-note helpers: children map, tree build, descendant IDs, cycle checks.
 */

export function buildNotesById(notes) {
  const byId = new Map();
  for (const n of notes) {
    byId.set(n._id.toString(), n);
  }
  return byId;
}

export function buildChildrenMap(notes) {
  const childrenByParent = new Map();
  for (const n of notes) {
    const key = n.parentId ? n.parentId.toString() : '__root__';
    if (!childrenByParent.has(key)) childrenByParent.set(key, []);
    childrenByParent.get(key).push(n);
  }
  return childrenByParent;
}

/** Iterative BFS — collect all descendant note ids under rootId. */
export function collectDescendantIds(rootId, childrenByParent) {
  const descendants = [];
  const queue = [...(childrenByParent.get(rootId.toString()) || [])];
  while (queue.length) {
    const child = queue.shift();
    descendants.push(child._id);
    const nested = childrenByParent.get(child._id.toString());
    if (nested?.length) queue.push(...nested);
  }
  return descendants;
}

/**
 * Build nested tree nodes for the sidebar.
 * @returns {Array<{ _id, title, icon, parentId, archived, updatedAt, children }>}
 */
export function buildNoteTree(notes) {
  const childrenByParent = buildChildrenMap(notes);

  function nest(parentKey) {
    const kids = childrenByParent.get(parentKey) || [];
    return kids
      .slice()
      .sort((a, b) => {
        const ta = a.title || '';
        const tb = b.title || '';
        const cmp = ta.localeCompare(tb, undefined, { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        return String(a._id).localeCompare(String(b._id));
      })
      .map((n) => ({
        _id: n._id,
        title: n.title,
        icon: n.icon || '',
        parentId: n.parentId || null,
        archived: !!n.archived,
        updatedAt: n.updatedAt,
        children: nest(n._id.toString()),
      }));
  }

  return nest('__root__');
}

/**
 * True if candidateParentId is the note itself or any descendant of noteId
 * (would create a cycle if noteId were reparented under candidateParentId).
 */
export function isDescendantOrSelf(noteId, candidateParentId, childrenByParent) {
  if (!candidateParentId) return false;
  const noteStr = noteId.toString();
  const parentStr = candidateParentId.toString();
  if (noteStr === parentStr) return true;
  const descendants = collectDescendantIds(noteId, childrenByParent);
  return descendants.some((id) => id.toString() === parentStr);
}

/**
 * Walk parentId pointers to build root → … → parent chain (excludes the note itself).
 */
export function buildAncestorChain(note, notesById) {
  const chain = [];
  let currentParentId = note.parentId;
  const visited = new Set();
  while (currentParentId && !visited.has(currentParentId.toString())) {
    visited.add(currentParentId.toString());
    const parent = notesById.get(currentParentId.toString());
    if (!parent) break;
    chain.unshift({
      _id: parent._id,
      title: parent.title,
      icon: parent.icon || '',
    });
    currentParentId = parent.parentId;
  }
  return chain;
}
