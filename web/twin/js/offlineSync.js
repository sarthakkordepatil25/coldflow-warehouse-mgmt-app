/**
 * ColdFlow Offline Snapshot Cache & Conflict-Aware Mutation Queue
 * - Caches last-known-good operational state (never stores passwords or raw secrets).
 * - Queues safe operator actions when offline with idempotency keys (clientMutationId).
 * - Detects 409 Conflict responses on replay so stale mobile/offline edits never silently clobber newer data.
 */
class ColdFlowOfflineSync {
  constructor() {
    this.SNAPSHOT_KEY = "coldflow_offline_snapshot_v1";
    this.QUEUE_KEY = "coldflow_sync_queue_v1";
    this.flushing = false;
  }

  loadSnapshot() {
    try {
      const raw = localStorage.getItem(this.SNAPSHOT_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  saveSnapshotSection(section, data) {
    try {
      const snap = this.loadSnapshot();
      snap[section] = data;
      snap.lastSyncedAt = Date.now();
      localStorage.setItem(this.SNAPSHOT_KEY, JSON.stringify(snap));
    } catch (_) {}
  }

  getLastSyncedAt() {
    const snap = this.loadSnapshot();
    return snap.lastSyncedAt || null;
  }

  clearSnapshot() {
    localStorage.removeItem(this.SNAPSHOT_KEY);
  }

  getQueue() {
    try {
      const raw = localStorage.getItem(this.QUEUE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  saveQueue(queue) {
    try {
      localStorage.setItem(this.QUEUE_KEY, JSON.stringify(queue));
    } catch (_) {}
  }

  getPendingCount() {
    return this.getQueue().filter((item) => item.status === "PENDING").length;
  }

  getConflictCount() {
    return this.getQueue().filter((item) => item.status === "CONFLICT").length;
  }

  enqueue(actionType, label, endpoint, payload) {
    const queue = this.getQueue();
    const mutationId = "mut-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
    const enrichedPayload = Object.assign({}, payload || {}, { clientMutationId: mutationId });
    const entry = {
      id: mutationId,
      actionType,
      label,
      endpoint,
      payload: enrichedPayload,
      createdAt: new Date().toISOString(),
      status: "PENDING",
      errorMessage: null,
      conflictBatch: null
    };
    queue.push(entry);
    this.saveQueue(queue);
    return entry;
  }

  discardItem(id) {
    const queue = this.getQueue().filter((q) => q.id !== id);
    this.saveQueue(queue);
  }

  retryItem(id) {
    const queue = this.getQueue().map((q) => (q.id === id ? Object.assign({}, q, { status: "PENDING", errorMessage: null }) : q));
    this.saveQueue(queue);
  }

  clearQueue() {
    localStorage.removeItem(this.QUEUE_KEY);
  }

  async flush(fetchJsonFn, onProgress) {
    if (this.flushing) return { synced: 0, conflicts: 0, remaining: this.getPendingCount() };
    const queue = this.getQueue();
    const pending = queue.filter((q) => q.status === "PENDING");
    if (pending.length === 0) return { synced: 0, conflicts: 0, remaining: 0 };

    this.flushing = true;
    let synced = 0;
    let conflicts = 0;

    try {
      const updatedQueue = [];
      for (const item of queue) {
        if (item.status !== "PENDING") {
          updatedQueue.push(item);
          continue;
        }
        try {
          const result = await fetchJsonFn(item.endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Client-Mutation-Id": item.id
            },
            body: JSON.stringify(item.payload)
          });

          if (result.ok) {
            synced++;
          } else if (result.status === 409) {
            conflicts++;
            updatedQueue.push(Object.assign({}, item, {
              status: "CONFLICT",
              errorMessage: result.data?.message || "Version/quantity conflict detected on server.",
              conflictBatch: result.data?.currentBatch || null
            }));
          } else if (result.status >= 400 && result.status < 500 && result.status !== 401) {
            updatedQueue.push(Object.assign({}, item, {
              status: "FAILED",
              errorMessage: result.data?.message || `Rejected (${result.status})`
            }));
          } else {
            updatedQueue.push(item);
          }
        } catch (_) {
          // Network still unreachable: keep pending
          updatedQueue.push(item);
        }
      }
      this.saveQueue(updatedQueue);
      if (onProgress) onProgress({ synced, conflicts, remaining: this.getPendingCount() });
      return { synced, conflicts, remaining: this.getPendingCount() };
    } finally {
      this.flushing = false;
    }
  }
}

window.ColdFlowOfflineSync = ColdFlowOfflineSync;
