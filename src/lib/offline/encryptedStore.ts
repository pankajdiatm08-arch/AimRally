"use client";

const DB_NAME = "mentorpool-offline-v1";
const DB_VERSION = 2;
const MATERIALS = "materials";
const KEYS = "keys";
const KEY_PREFIX = "device-material-key:";
const MAX_ITEM_BYTES = 100 * 1024 * 1024;
const MAX_LIBRARY_BYTES = 500 * 1024 * 1024;

export type OfflineMaterial = {
  id: string;
  sessionId: string;
  title: string;
  contentType: string;
  sizeBytes: number;
  savedAt: string;
};

type StoredMaterial = {
  id: string;
  ownerId: string;
  materialId: string;
  sessionId: string;
  title: string;
  contentType: string;
  sizeBytes: number;
  savedAt: string;
  digestHex: string;
  iv: ArrayBuffer;
  ciphertext: ArrayBuffer;
};

function storageId(ownerId: string, materialId: string): string {
  if (!ownerId || !materialId) throw new Error("Offline material identity is missing.");
  return `${ownerId}:${materialId}`;
}

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error ?? new Error("Offline storage failed."));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Offline storage was aborted."));
    tx.onerror = () => reject(tx.error ?? new Error("Offline storage failed."));
  });
}

async function openDb(): Promise<IDBDatabase> {
  if (typeof window === "undefined" || !("indexedDB" in window) || !window.crypto?.subtle) {
    throw new Error("This browser does not support encrypted offline storage.");
  }
  return await new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = (event) => {
      const db = open.result;
      if (!db.objectStoreNames.contains(MATERIALS)) db.createObjectStore(MATERIALS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS);

      // Version 1 was device-wide. Clear it rather than risk showing one
      // signed-in person's authorised material to another person using the
      // same browser profile. Version 2 binds records and keys to a user ID.
      if ((event.oldVersion ?? 0) > 0 && (event.oldVersion ?? 0) < 2) {
        open.transaction?.objectStore(MATERIALS).clear();
        open.transaction?.objectStore(KEYS).clear();
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error("Could not open offline storage."));
  });
}

function isCryptoKey(value: unknown): value is CryptoKey {
  return typeof CryptoKey !== "undefined" && value instanceof CryptoKey;
}

async function deviceKey(db: IDBDatabase, ownerId: string): Promise<CryptoKey> {
  const keyId = `${KEY_PREFIX}${ownerId}`;
  const readTx = db.transaction(KEYS, "readonly");
  const existing = await request(readTx.objectStore(KEYS).get(keyId));
  await transactionDone(readTx);
  if (isCryptoKey(existing)) return existing;

  // Non-extractable: application JavaScript can use the key but cannot
  // export it as raw bytes. A separate key is generated for each signed-in
  // identity in this browser profile.
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  const writeTx = db.transaction(KEYS, "readwrite");
  writeTx.objectStore(KEYS).put(key, keyId);
  await transactionDone(writeTx);
  return key;
}

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("");
}

async function digestHex(bytes: ArrayBuffer): Promise<string> {
  return bytesToHex(await crypto.subtle.digest("SHA-256", bytes));
}

async function rowsForOwner(db: IDBDatabase, ownerId: string): Promise<StoredMaterial[]> {
  const tx = db.transaction(MATERIALS, "readonly");
  const rows = await request(tx.objectStore(MATERIALS).getAll()) as StoredMaterial[];
  await transactionDone(tx);
  return rows.filter((row) => row.ownerId === ownerId);
}

export async function saveEncryptedMaterial(input: {
  ownerId: string;
  id: string;
  sessionId: string;
  title: string;
  contentType: string;
  bytes: ArrayBuffer;
}): Promise<void> {
  if (input.bytes.byteLength <= 0) throw new Error("That material is empty.");
  if (input.bytes.byteLength > MAX_ITEM_BYTES) {
    throw new Error("That material is larger than the 100 MB offline limit.");
  }

  const db = await openDb();
  try {
    const current = await rowsForOwner(db, input.ownerId);
    const existing = current.find((row) => row.materialId === input.id);
    const projected = current.reduce((sum, row) => sum + row.sizeBytes, 0)
      - (existing?.sizeBytes ?? 0) + input.bytes.byteLength;
    if (projected > MAX_LIBRARY_BYTES) {
      throw new Error("This offline library has reached its 500 MB safety limit. Remove an older item first.");
    }

    const estimate = await navigator.storage?.estimate?.();
    if (estimate?.quota && estimate.usage != null
        && estimate.usage + input.bytes.byteLength > estimate.quota * 0.9) {
      throw new Error("This device is low on browser storage. Remove an offline item or free device space.");
    }

    const key = await deviceKey(db, input.ownerId);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const [ciphertext, digest] = await Promise.all([
      crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, input.bytes),
      digestHex(input.bytes),
    ]);
    const tx = db.transaction(MATERIALS, "readwrite");
    tx.objectStore(MATERIALS).put({
      id: storageId(input.ownerId, input.id),
      ownerId: input.ownerId,
      materialId: input.id,
      sessionId: input.sessionId,
      title: input.title,
      contentType: input.contentType || "application/octet-stream",
      sizeBytes: input.bytes.byteLength,
      savedAt: new Date().toISOString(),
      digestHex: digest,
      iv: iv.buffer,
      ciphertext,
    } satisfies StoredMaterial);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function listOfflineMaterials(ownerId: string): Promise<OfflineMaterial[]> {
  const db = await openDb();
  try {
    return (await rowsForOwner(db, ownerId))
      .map((row) => ({
        id: row.materialId,
        sessionId: row.sessionId,
        title: row.title,
        contentType: row.contentType,
        sizeBytes: row.sizeBytes,
        savedAt: row.savedAt,
      }))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  } finally {
    db.close();
  }
}

export async function readOfflineMaterial(
  ownerId: string,
  materialId: string
): Promise<{ material: OfflineMaterial; blob: Blob }> {
  const db = await openDb();
  try {
    const tx = db.transaction(MATERIALS, "readonly");
    const row = await request(tx.objectStore(MATERIALS).get(storageId(ownerId, materialId))) as StoredMaterial | undefined;
    await transactionDone(tx);
    if (!row || row.ownerId !== ownerId) {
      throw new Error("That offline item is no longer stored for this signed-in profile.");
    }
    const key = await deviceKey(db, ownerId);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(row.iv) },
      key,
      row.ciphertext
    );
    if (row.digestHex && await digestHex(plaintext) !== row.digestHex) {
      throw new Error("That offline item failed its integrity check. Remove it and save a fresh copy.");
    }
    return {
      material: {
        id: row.materialId,
        sessionId: row.sessionId,
        title: row.title,
        contentType: row.contentType,
        sizeBytes: row.sizeBytes,
        savedAt: row.savedAt,
      },
      blob: new Blob([plaintext], { type: row.contentType }),
    };
  } finally {
    db.close();
  }
}

export async function removeOfflineMaterial(ownerId: string, materialId: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(MATERIALS, "readwrite");
    tx.objectStore(MATERIALS).delete(storageId(ownerId, materialId));
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function clearOfflineMaterials(ownerId: string): Promise<void> {
  const db = await openDb();
  try {
    const rows = await rowsForOwner(db, ownerId);
    const tx = db.transaction([MATERIALS, KEYS], "readwrite");
    const materials = tx.objectStore(MATERIALS);
    for (const row of rows) materials.delete(row.id);
    tx.objectStore(KEYS).delete(`${KEY_PREFIX}${ownerId}`);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}
