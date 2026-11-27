import type {
  OfflineBusinessRecord,
  OfflineCampaignRecord,
  OfflineSnapshot,
} from "@/app/api/offline/snapshot/route";
import { apiFetch } from "@/lib/client-request";
import type { Audit } from "@/lib/shared";
import { registerServiceWorker } from "./push-client";

export type { OfflineSnapshot };

const DB_NAME = "visibility-studio-offline";
const DB_VERSION = 1;

const WARM_ROUTES = [
  "/offline",
  "/app",
  "/app/audits",
  "/app/campaigns",
  "/app/contacts",
  "/app/emails",
];

export type OfflineOutboxMutation = {
  id?: number;
  accountId: number;
  type: "update_business_crm";
  targetId: number;
  payload: { crm_status: string };
  createdAt?: string;
};

type SnapshotMetaRecord = {
  accountId: number;
  syncedAt: string;
  account: OfflineSnapshot["account"];
  stats: OfflineSnapshot["stats"];
};

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not supported in this browser"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("snapshots")) {
        db.createObjectStore("snapshots", { keyPath: "accountId" });
      }
      if (!db.objectStoreNames.contains("audits")) {
        const s = db.createObjectStore("audits", { keyPath: "pk" });
        s.createIndex("by_account", "accountId", { unique: false });
      }
      if (!db.objectStoreNames.contains("businesses")) {
        const s = db.createObjectStore("businesses", { keyPath: "pk" });
        s.createIndex("by_account", "accountId", { unique: false });
        s.createIndex("by_audit", "auditId", { unique: false });
      }
      if (!db.objectStoreNames.contains("campaigns")) {
        const s = db.createObjectStore("campaigns", { keyPath: "pk" });
        s.createIndex("by_account", "accountId", { unique: false });
      }
      if (!db.objectStoreNames.contains("outbox")) {
        db.createObjectStore("outbox", { keyPath: "id", autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function deleteByAccountIndex(store: IDBObjectStore, accountId: number) {
  const index = store.index("by_account");
  const req = index.openKeyCursor(IDBKeyRange.only(accountId));
  req.onsuccess = () => {
    const cursor = req.result;
    if (cursor) {
      store.delete(cursor.primaryKey);
      cursor.continue();
    }
  };
}

function postSwMessage(message: Record<string, unknown>): Promise<void> {
  return new Promise((resolve) => {
    if (
      typeof navigator === "undefined" ||
      !("serviceWorker" in navigator) ||
      !navigator.serviceWorker.controller
    ) {
      resolve();
      return;
    }
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(), 3500);
    channel.port1.onmessage = () => {
      window.clearTimeout(timer);
      resolve();
    };
    navigator.serviceWorker.controller.postMessage(message, [channel.port2]);
  });
}

export async function saveOfflineSnapshot(
  snapshot: OfflineSnapshot,
): Promise<void> {
  const db = await openIdb();
  try {
    const accountId = snapshot.account.id;
    const tx = db.transaction(
      ["meta", "snapshots", "audits", "businesses", "campaigns"],
      "readwrite",
    );

    tx.objectStore("meta").put({
      key: "active_account_id",
      value: accountId,
    });

    const metaRecord: SnapshotMetaRecord = {
      accountId,
      syncedAt: snapshot.syncedAt,
      account: snapshot.account,
      stats: snapshot.stats,
    };
    tx.objectStore("snapshots").put(metaRecord);

    const auditsStore = tx.objectStore("audits");
    const bizStore = tx.objectStore("businesses");
    const campStore = tx.objectStore("campaigns");

    deleteByAccountIndex(auditsStore, accountId);
    deleteByAccountIndex(bizStore, accountId);
    deleteByAccountIndex(campStore, accountId);

    for (const a of snapshot.audits) {
      auditsStore.put({ ...a, pk: `${accountId}:${a.id}`, accountId });
    }
    for (const b of snapshot.businesses) {
      bizStore.put({
        ...b,
        pk: `${accountId}:${b.id}`,
        accountId,
        auditId: b.audit_id,
      });
    }
    for (const c of snapshot.campaigns) {
      campStore.put({ ...c, pk: `${accountId}:${c.id}`, accountId });
    }

    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function loadOfflineSnapshot(
  requestedAccountId?: number,
): Promise<OfflineSnapshot | null> {
  const db = await openIdb();
  try {
    const tx = db.transaction(
      ["meta", "snapshots", "audits", "businesses", "campaigns"],
      "readonly",
    );

    let accountId = requestedAccountId;
    if (!accountId) {
      const active = (await reqPromise(
        tx.objectStore("meta").get("active_account_id"),
      )) as { key: string; value: number } | undefined;
      accountId = active?.value;
    }
    if (!accountId) return null;

    const snapMeta = (await reqPromise(
      tx.objectStore("snapshots").get(accountId),
    )) as SnapshotMetaRecord | undefined;
    if (!snapMeta) return null;

    const [rawAudits, rawBiz, rawCampaigns] = await Promise.all([
      reqPromise(
        tx
          .objectStore("audits")
          .index("by_account")
          .getAll(IDBKeyRange.only(accountId)),
      ),
      reqPromise(
        tx
          .objectStore("businesses")
          .index("by_account")
          .getAll(IDBKeyRange.only(accountId)),
      ),
      reqPromise(
        tx
          .objectStore("campaigns")
          .index("by_account")
          .getAll(IDBKeyRange.only(accountId)),
      ),
    ]);

    const audits = (
      rawAudits as (Audit & { pk?: string; accountId?: number })[]
    )
      .map(({ pk: _pk, accountId: _a, ...rest }) => rest)
      .sort((a, b) => b.id - a.id);

    const businesses = (
      rawBiz as (OfflineBusinessRecord & {
        pk?: string;
        accountId?: number;
        auditId?: number;
      })[]
    )
      .map(({ pk: _pk, accountId: _a, auditId: _au, ...rest }) => rest)
      .sort((a, b) => b.id - a.id);

    const campaigns = (
      rawCampaigns as (OfflineCampaignRecord & {
        pk?: string;
        accountId?: number;
      })[]
    )
      .map(({ pk: _pk, accountId: _a, ...rest }) => rest)
      .sort((a, b) => b.id - a.id);

    return {
      version: 1,
      syncedAt: snapMeta.syncedAt,
      account: snapMeta.account,
      stats: snapMeta.stats,
      audits,
      businesses,
      campaigns,
    };
  } finally {
    db.close();
  }
}

export async function applyLocalBusinessStatus(
  accountId: number,
  businessId: number,
  crmStatus: string,
): Promise<void> {
  const db = await openIdb();
  try {
    const tx = db.transaction("businesses", "readwrite");
    const store = tx.objectStore("businesses");
    const pk = `${accountId}:${businessId}`;
    const existing = await reqPromise(store.get(pk));
    if (existing) {
      store.put({ ...existing, crm_status: crmStatus });
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function queueOfflineMutation(
  mutation: OfflineOutboxMutation,
): Promise<void> {
  const db = await openIdb();
  try {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").add({
      ...mutation,
      createdAt: new Date().toISOString(),
    });
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function listOutboxMutations(): Promise<OfflineOutboxMutation[]> {
  const db = await openIdb();
  try {
    const tx = db.transaction("outbox", "readonly");
    return (await reqPromise(
      tx.objectStore("outbox").getAll(),
    )) as OfflineOutboxMutation[];
  } finally {
    db.close();
  }
}

async function deleteOutboxMutation(id: number): Promise<void> {
  const db = await openIdb();
  try {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").delete(id);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function flushOfflineOutbox(): Promise<{
  flushed: number;
  remaining: number;
}> {
  const items = await listOutboxMutations().catch(() => []);
  if (
    items.length === 0 ||
    (typeof navigator !== "undefined" && !navigator.onLine)
  ) {
    return { flushed: 0, remaining: items.length };
  }

  let flushed = 0;
  for (const item of items) {
    if (!item.id) continue;
    try {
      if (item.type === "update_business_crm") {
        await apiFetch(`/api/businesses/${item.targetId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(item.payload),
        });
      }
      await deleteOutboxMutation(item.id);
      flushed++;
    } catch {
      // Leave in outbox for next reconnect attempt.
    }
  }

  return { flushed, remaining: Math.max(0, items.length - flushed) };
}

export async function syncWorkspaceForOffline(): Promise<OfflineSnapshot> {
  await flushOfflineOutbox().catch(() => {});
  const res = await apiFetch("/api/offline/snapshot");
  const snapshot = (await res.json()) as OfflineSnapshot;
  await saveOfflineSnapshot(snapshot);
  await registerServiceWorker();
  await postSwMessage({ type: "WARM_OFFLINE_CACHE", urls: WARM_ROUTES });
  return snapshot;
}

export async function clearOfflineStorage(): Promise<void> {
  if (typeof indexedDB !== "undefined") {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }
  await postSwMessage({ type: "CLEAR_USER_CACHES" }).catch(() => {});
}
