/* ============================================================
   হিসাবঘর — Repository Layer (IndexedDB)
   UI and Engine never touch IndexedDB directly — everything
   goes through Repo.* below. This is the only file that knows
   about object stores, indices and transactions.
   ============================================================ */
const DB_NAME = "hishabghor_db";
const DB_VERSION = 7;

const STORES = {
  workspaces: "id",
  accounts: "id",
  categories: "id",
  transactions: "id",
  transfers: "id",
  budgets: "id",
  debts: "id",
  bills: "id",
  documents: "id",     // khata photos + other attachments
  settings: "id",
  audit_logs: "id",
  funds: "id",         // general/zakat/sadaqah funds (madrasa/mosque/school)
  donations: "id",       // donation records (linked to a transaction for cash accounting)
  salaries: "id",       // employee salary records
  members: "id",        // customers/suppliers/donors/employees (shared directory)
  inventory: "id",       // shop SKU/stock
  sales: "id",           // shop sales (linked to inventory + members)
  purchases: "id",       // shop purchases (linked to inventory + members)
  tags: "id",             // free-form tags, assignable to transactions
  notes: "id",            // standalone notes, optionally linked to a transaction
  savings_goals: "id",     // savings goal tracking (#34)
  hostel_fees: "id",        // hostel resident monthly seat/food fee collection records
  recurring_transactions: "id",  // recurring transaction templates (#38)
  transaction_templates: "id",    // one-tap transaction templates (#92)
};

let _dbPromise = null;

function openDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath });
          // Every entity is workspace-scoped except workspaces/settings themselves.
          if (!["workspaces", "settings"].includes(name)) {
            store.createIndex("by_workspace", "workspace_id", { unique: false });
          }
          if (["transactions", "transfers"].includes(name)) {
            store.createIndex("by_ws_date", ["workspace_id", "date"], { unique: false });
            store.createIndex("by_account", "account_id", { unique: false });
          }
          if (name === "transactions") {
            store.createIndex("by_ws_category", ["workspace_id", "category_id"], { unique: false });
          }
          if (["sales", "purchases"].includes(name)) {
            store.createIndex("by_ws_date", ["workspace_id", "date"], { unique: false });
            store.createIndex("by_member", "member_id", { unique: false });
            store.createIndex("by_item", "item_id", { unique: false });
          }
          if (name === "documents") {
            store.createIndex("by_ws_period", ["workspace_id", "year", "month"], { unique: false });
          }
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _dbPromise;
}

function tx(storeName, mode = "readonly") {
  return openDB().then((db) => db.transaction(storeName, mode).objectStore(storeName));
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return "id-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/* ---- Generic CRUD used by every entity repo ---- */
const Generic = (storeName) => ({
  async all(workspaceId) {
    const store = await tx(storeName);
    if (!workspaceId || ["workspaces", "settings"].includes(storeName)) {
      return reqToPromise(store.getAll());
    }
    const idx = store.index("by_workspace");
    return reqToPromise(idx.getAll(IDBKeyRange.only(workspaceId)));
  },
  async get(id) {
    const store = await tx(storeName);
    return reqToPromise(store.get(id));
  },
  async put(record) {
    if (!record.id) record.id = uuid();
    record.updated_at = Date.now();
    if (!record.created_at) record.created_at = record.updated_at;
    const store = await tx(storeName, "readwrite");
    await reqToPromise(store.put(record));
    return record;
  },
  async remove(id) {
    const store = await tx(storeName, "readwrite");
    await reqToPromise(store.delete(id));
  },
});

const Repo = {
  workspaces: Generic("workspaces"),
  accounts: Generic("accounts"),
  categories: Generic("categories"),
  transactions: Generic("transactions"),
  transfers: Generic("transfers"),
  budgets: Generic("budgets"),
  debts: Generic("debts"),
  bills: Generic("bills"),
  documents: Generic("documents"),
  settings: Generic("settings"),
  audit_logs: Generic("audit_logs"),
  funds: Generic("funds"),
  donations: Generic("donations"),
  salaries: Generic("salaries"),
  tags: Generic("tags"),
  notes: Generic("notes"),
  savings_goals: Generic("savings_goals"),
  hostel_fees: Generic("hostel_fees"),
  recurring_transactions: Generic("recurring_transactions"),
  transaction_templates: Generic("transaction_templates"),
  members: Generic("members"),
  inventory: Generic("inventory"),
  sales: Generic("sales"),
  purchases: Generic("purchases"),

  async txForRange(workspaceId, fromISO, toISO) {
    const store = await tx("transactions");
    const idx = store.index("by_ws_date");
    const range = IDBKeyRange.bound([workspaceId, fromISO], [workspaceId, toISO]);
    return reqToPromise(idx.getAll(range));
  },

  async exportAll() {
    const dump = {};
    for (const name of Object.keys(STORES)) {
      dump[name] = await Generic(name).all(null);
    }
    dump.__meta = { app: "hishabghor", version: DB_VERSION, exported_at: new Date().toISOString() };
    return dump;
  },

  async importAll(dump, mode = "merge") {
    const db = await openDB();
    const names = Object.keys(STORES).filter((n) => Array.isArray(dump[n]));
    const t = db.transaction(names, "readwrite");
    if (mode === "replace") {
      for (const n of names) t.objectStore(n).clear();
    }
    for (const n of names) {
      const store = t.objectStore(n);
      for (const rec of dump[n]) store.put(rec);
    }
    return new Promise((resolve, reject) => {
      t.oncomplete = () => resolve(true);
      t.onerror = () => reject(t.error);
    });
  },
};

window.Repo = Repo;
window.uuid = uuid;
