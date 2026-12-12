import { randomUUID } from "node:crypto";

// A cursor confers no authority. Re-select the snapshot and check each returned file on every call.
export function pagination() {
  const cursors = new Map();
  function offset(snapshot, key, cursor) {
    if (cursor === undefined) return { index: 0 };
    const row = cursors.get(cursor);
    return row?.snapshotId === snapshot.snapshotId && row.key === key ? row.offset : undefined;
  }
  function nextPage(snapshot, key, nextOffset, truncated) {
    if (!truncated) return { truncated: false };
    const nextCursor = randomUUID();
    cursors.set(nextCursor, { snapshotId: snapshot.snapshotId, key, offset: nextOffset });
    if (cursors.size > 256) cursors.delete(cursors.keys().next().value);
    return { truncated: true, nextCursor };
  }

  return { offset, nextPage };
}
