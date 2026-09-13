/* ============================================================
   হিসাবঘর — App shell (UI layer)
   Rule: this file never computes money math — it only calls
   Engine.* and Repo.* and renders the result.
   ============================================================ */
const App = {
  state: {
    workspaces: [],
    activeWorkspaceId: null,
    accounts: [],
    categories: [],
    transactions: [],
    transfers: [],
    budgets: [],
    funds: [],
    donations: [],
    salaries: [],
    members: [],
    inventory: [],
    sales: [],
    purchases: [],
    documents: [],
    tags: [],
    notes: [],
    debts: [],
    bills: [],
    savingsGoals: [],
    hostelFees: [],
    recurringTx: [],
    templates: [],
    auditLogs: [],
    auditSearch: "",
    auditActionFilter: "",
    globalSearchQuery: "",
    settings: { id: "app", theme: "system", hide_balance: false, pin_hash: null, auto_lock: "never", failed_attempts: 0, lockout_until: 0, biometric_enabled: false, biometric_credential_id: null, lock_method: "none", password_hash: null, pattern_hash: null },
    profile: { id: "profile", picture: "", full_name: "", phone: "", email: "", address: "", occupation: "", currency: "BDT", language: "bn", date_format: "DD/MM/YYYY" },
    route: "dashboard",
    txFilter: "all", // all | income | expense | transfer
    txSearch: "",
    txDatePreset: "all", // all | today | yesterday | week | month | lastmonth | year | custom
    txDateFrom: "",
    txDateTo: "",
    txAccountFilter: "",
    txCategoryFilter: "",
    txTagFilter: "",
    locked: false,
  },

  async init() {
    await this.loadSettings();
    this.applyTheme();
    await this.loadWorkspaces();
    if (this.state.settings.lock_method && this.state.settings.lock_method !== "none") {
      this.state.locked = true;
      this.renderLock();
    } else {
      await this.enterActiveWorkspace();
      this.render();
    }
    this.bindGlobalEvents();
    this.registerSW();
    this.bindAutoLock();
  },

  AUTO_LOCK_SECONDS: { immediately: 0, "30s": 30, "1m": 60, "5m": 300, "15m": 900, never: null },
  AUTO_LOCK_LABELS: { immediately: "সাথে সাথে", "30s": "৩০ সেকেন্ড", "1m": "১ মিনিট", "5m": "৫ মিনিট", "15m": "১৫ মিনিট", never: "কখনো না" },

  bindAutoLock() {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this._hiddenAt = Date.now();
      } else if (this._hiddenAt && this.state.settings.lock_method && this.state.settings.lock_method !== "none" && !this.state.locked) {
        const key = this.state.settings.auto_lock || "never";
        const thresholdSec = this.AUTO_LOCK_SECONDS[key];
        if (thresholdSec !== null && thresholdSec !== undefined) {
          const elapsedSec = (Date.now() - this._hiddenAt) / 1000;
          if (elapsedSec >= thresholdSec) {
            this.state.locked = true;
            this.renderLock();
          }
        }
      }
    });
  },

  async loadSettings() {
    const rows = await Repo.settings.all(null);
    const found = rows.find((r) => r.id === "app");
    // Merge onto defaults (not replace) so older stored records — from before auto-lock/
    // failed-attempt fields existed — still get sane defaults for the new fields (#4, #3).
    if (found) this.state.settings = { ...this.state.settings, ...found };
    else await Repo.settings.put(this.state.settings);
    // Backward-compat migration: users who set a PIN before lock_method existed had only
    // pin_hash set. Never silently drop their existing lock — infer lock_method='pin' once.
    if ((!this.state.settings.lock_method || this.state.settings.lock_method === "none") && this.state.settings.pin_hash) {
      this.state.settings.lock_method = "pin";
      await this.saveSettings();
    }
    const profileRow = rows.find((r) => r.id === "profile");
    if (profileRow) this.state.profile = { ...this.state.profile, ...profileRow };
    Engine.currencySymbol = Engine.CURRENCY_SYMBOLS[this.state.profile.currency] || "৳";
  },
  async saveSettings() {
    await Repo.settings.put(this.state.settings);
  },
  async saveProfile() {
    await Repo.settings.put(this.state.profile);
    Engine.currencySymbol = Engine.CURRENCY_SYMBOLS[this.state.profile.currency] || "৳";
  },

  applyTheme() {
    document.documentElement.setAttribute("data-theme", this.state.settings.theme || "system");
  },

  async loadWorkspaces() {
    this.state.workspaces = await Repo.workspaces.all(null);
    if (!this.state.workspaces.length) {
      const ws = await this.createWorkspace("ব্যক্তিগত", "personal");
      this.state.activeWorkspaceId = ws.id;
    } else {
      this.state.activeWorkspaceId = this.state.settings.active_workspace_id || this.state.workspaces[0].id;
    }
  },

  WORKSPACE_TYPES: {
    personal: { label: "ব্যক্তিগত", icon: "🏠" },
    madrasa: { label: "মাদ্রাসা", icon: "🕌" },
    mosque: { label: "মসজিদ", icon: "🕋" },
    school: { label: "স্কুল", icon: "🏫" },
    shop: { label: "দোকান / ব্যবসা", icon: "🏪" },
    hostel: { label: "হোস্টেল", icon: "🏨" },
    custom: { label: "কাস্টম", icon: "🗂️" },
  },
  DEFAULT_CATEGORIES: {
    expense: [
      ["খাবার", "🍛"], ["যাতায়াত", "🚌"], ["বিল", "🧾"], ["কেনাকাটা", "🛍️"],
      ["স্বাস্থ্য", "💊"], ["শিক্ষা", "📚"], ["অন্যান্য", "🔘"],
    ],
    income: [
      ["বেতন", "💼"], ["ব্যবসা", "📈"], ["উপহার", "🎁"], ["অন্যান্য আয়", "🔘"],
    ],
  },
  // Workspace-type-specific presets (#12). Personal/shop/custom keep the generic set above;
  // madrasa/mosque/school get these additional named categories seeded on creation only —
  // never touches categories a user has already created or renamed.
  WORKSPACE_CATEGORY_PRESETS: {
    madrasa: {
      income: [["ছাত্র বেতন/ফি", "🎓"], ["ভর্তি ফি", "📝"], ["দান", "🤲"], ["অনুদান", "🎁"], ["ওয়াকফ", "🕌"], ["ফান্ড", "💰"]],
      expense: [["শিক্ষক বেতন", "👨‍🏫"], ["স্টাফ বেতন", "👥"], ["বিদ্যুৎ বিল", "💡"], ["পানির বিল", "🚰"], ["ইন্টারনেট বিল", "🌐"],
        ["খাবার", "🍛"], ["রক্ষণাবেক্ষণ", "🔧"], ["শিক্ষা সামগ্রী", "📚"], ["আসবাবপত্র", "🪑"], ["অফিস খরচ", "🗂️"], ["অনুষ্ঠান", "🎉"]],
    },
    mosque: {
      income: [["দান", "🤲"], ["জুমার দান", "🕌"], ["যাকাত ফান্ড", "💰"], ["ওয়াকফ", "🕌"], ["অনুদান", "🎁"]],
      expense: [["ইমাম বেতন", "🕌"], ["মুয়াজ্জিন বেতন", "🔊"], ["বিদ্যুৎ বিল", "💡"], ["পানির বিল", "🚰"], ["পরিষ্কার-পরিচ্ছন্নতা", "🧹"],
        ["সাউন্ড সিস্টেম", "🔊"], ["নির্মাণ কাজ", "🏗️"], ["রক্ষণাবেক্ষণ", "🔧"], ["কার্পেট", "🟩"], ["ফ্যান/এসি", "🌀"], ["রমজান/ইফতার", "🌙"]],
    },
    school: {
      income: [["বেতন (টিউশন)", "🎓"], ["ভর্তি ফি", "📝"], ["পরীক্ষার ফি", "📄"], ["রেজিস্ট্রেশন ফি", "🗒️"], ["দান", "🤲"], ["অনুদান", "🎁"]],
      expense: [["শিক্ষক বেতন", "👨‍🏫"], ["স্টাফ বেতন", "👥"], ["ভাড়া", "🏢"], ["বিদ্যুৎ বিল", "💡"], ["পানির বিল", "🚰"],
        ["স্টেশনারি", "✏️"], ["কম্পিউটার", "💻"], ["রক্ষণাবেক্ষণ", "🔧"], ["আসবাবপত্র", "🪑"], ["পরীক্ষা খরচ", "📄"], ["অনুষ্ঠান", "🎉"]],
    },
    hostel: {
      income: [["সিট ভাড়া", "🛏️"], ["খাবার ফি", "🍽️"], ["জামানত", "💰"], ["ভর্তি ফি", "📝"], ["অন্যান্য আয়", "🔘"]],
      expense: [["বাবুর্চি বেতন", "👨‍🍳"], ["স্টাফ বেতন", "👥"], ["বিদ্যুৎ বিল", "💡"], ["পানির বিল", "🚰"], ["গ্যাস বিল", "🔥"],
        ["ইন্টারনেট বিল", "🌐"], ["খাদ্য সামগ্রী ক্রয়", "🛒"], ["রক্ষণাবেক্ষণ", "🔧"], ["আসবাবপত্র", "🪑"]],
    },
  },

  async createWorkspace(name, type) {
    const ws = await Repo.workspaces.put({ name, type });
    // seed defaults
    await Repo.accounts.put({ workspace_id: ws.id, name: "নগদ", type: "cash", opening_balance: 0, color: "#1F6F5C" });
    let order = 0;
    for (const [catName, icon] of this.DEFAULT_CATEGORIES.expense) {
      await Repo.categories.put({ workspace_id: ws.id, name: catName, icon, type: "expense", sort_order: order++ });
    }
    for (const [catName, icon] of this.DEFAULT_CATEGORIES.income) {
      await Repo.categories.put({ workspace_id: ws.id, name: catName, icon, type: "income", sort_order: order++ });
    }
    const preset = this.WORKSPACE_CATEGORY_PRESETS[type];
    if (preset) {
      for (const [catName, icon] of preset.income) {
        await Repo.categories.put({ workspace_id: ws.id, name: catName, icon, type: "income", sort_order: order++ });
      }
      for (const [catName, icon] of preset.expense) {
        await Repo.categories.put({ workspace_id: ws.id, name: catName, icon, type: "expense", sort_order: order++ });
      }
    }
    this.state.workspaces.push(ws);
    return ws;
  },

  async enterActiveWorkspace() {
    const wid = this.state.activeWorkspaceId;
    [
      this.state.accounts, this.state.categories, this.state.transactions, this.state.transfers, this.state.budgets,
      this.state.funds, this.state.donations, this.state.salaries, this.state.members,
      this.state.inventory, this.state.sales, this.state.purchases, this.state.documents,
      this.state.tags, this.state.notes,
      this.state.debts, this.state.bills, this.state.savingsGoals, this.state.hostelFees,
      this.state.recurringTx, this.state.templates, this.state.auditLogs,
    ] = await Promise.all([
      Repo.accounts.all(wid),
      Repo.categories.all(wid),
      Repo.transactions.all(wid),
      Repo.transfers.all(wid),
      Repo.budgets.all(wid),
      Repo.funds.all(wid),
      Repo.donations.all(wid),
      Repo.salaries.all(wid),
      Repo.members.all(wid),
      Repo.inventory.all(wid),
      Repo.sales.all(wid),
      Repo.purchases.all(wid),
      Repo.documents.all(wid),
      Repo.tags.all(wid),
      Repo.notes.all(wid),
      Repo.debts.all(wid),
      Repo.bills.all(wid),
      Repo.savings_goals.all(wid),
      Repo.hostel_fees.all(wid),
      Repo.recurring_transactions.all(wid),
      Repo.transaction_templates.all(wid),
      Repo.audit_logs.all(wid),
    ]);
    await this.generateDueRecurringTransactions();
  },

  async switchWorkspace(id) {
    this.state.activeWorkspaceId = id;
    this.state.settings.active_workspace_id = id;
    await this.saveSettings();
    await this.enterActiveWorkspace();
    this.state.route = "dashboard";
    this.render();
  },

  get activeWorkspace() {
    return this.state.workspaces.find((w) => w.id === this.state.activeWorkspaceId);
  },

  // ---------------------------------------------------------
  // RENDER ROOT
  // ---------------------------------------------------------
  render() {
    const root = document.getElementById("app");
    root.innerHTML = `
      ${this.renderTopbar()}
      <div id="screen">${this.renderScreen()}</div>
      ${this.renderBottomNav()}
      ${this.renderFab()}
      <div class="scrim" id="scrim"></div>
      <div class="sheet-scrim" id="sheetHost"></div>
      <div class="toast" id="toast"></div>
    `;
    this.bindScreenEvents();
  },

  renderTopbar() {
    const ws = this.activeWorkspace;
    const t = this.WORKSPACE_TYPES[ws?.type] || { label: "", icon: "🏠" };
    return `
      <div class="topbar">
        <button class="ws-pill" id="wsPillBtn">
          <span>${t.icon}</span>
          <span style="font-weight:700;font-size:13.5px;">${ws ? ws.name : "..."}</span>
          <span style="font-size:10px;color:var(--text-dim)">▾</span>
        </button>
        <div style="display:flex;gap:8px;">
          <button class="icon-btn" id="hideBalBtn">${this.state.settings.hide_balance ? "🙈" : "👁️"}</button>
          <button class="icon-btn" id="settingsBtn">⚙️</button>
        </div>
      </div>`;
  },

  renderScreen() {
    switch (this.state.route) {
      case "dashboard": return this.renderDashboard();
      case "transactions": return this.renderTransactions();
      case "budgets": return this.renderBudgets();
      case "accounts": return this.renderAccounts();
      case "settings": return this.renderSettings();
      case "modules": return this.renderModules();
      case "photos": return this.renderPhotos();
      case "funds": return this.renderFunds();
      case "donations": return this.renderDonations();
      case "salaries": return this.renderSalaries();
      case "approvals": return this.renderApprovals();
      case "inventory": return this.renderInventory();
      case "sales": return this.renderSales();
      case "purchases": return this.renderPurchases();
      case "ledger": return this.renderLedger();
      case "reports": return this.renderReports();
      case "profile": return this.renderProfile();
      case "notes": return this.renderNotes();
      case "savingsgoals": return this.renderSavingsGoals();
      case "debts": return this.renderDebts();
      case "bills": return this.renderBills();
      case "weeklyreport": return this.renderWeeklyReport();
      case "yearlyreport": return this.renderYearlyReport();
      case "residents": return this.renderResidents();
      case "hostelfees": return this.renderHostelFees();
      case "recurring": return this.renderRecurring();
      case "templates": return this.renderTemplates();
      case "auditlog": return this.renderAuditLog();
      case "privacy": return this.renderPrivacyDashboard();
      case "privacypolicy": return this.renderPrivacyPolicy();
      case "globalsearch": return this.renderGlobalSearch();
      default: return "";
    }
  },

  renderBottomNav() {
    const items = [
      ["dashboard", "🏠", "হোম"],
      ["transactions", "📜", "লেনদেন"],
      ["budgets", "🎯", "বাজেট"],
      ["accounts", "🏦", "হিসাব"],
      ["modules", "🧩", "মডিউল"],
    ];
    return `<div class="bottom-nav">
      ${items.map(([r, ic, label]) => `
        <button class="nav-btn ${this.state.route === r ? "active" : ""}" data-nav="${r}">
          <span class="ic">${ic}</span><span>${label}</span>
        </button>`).join("")}
    </div>`;
  },

  renderFab() {
    return `
      <div class="fab-wrap">
        <div class="radial-menu" id="radialMenu">
          <button class="radial-item" data-quick="transfer"><span class="ic">🔁</span>ট্রান্সফার</button>
          <button class="radial-item" data-quick="income"><span class="ic" style="background:var(--emerald)">＋</span>আয় যোগ করুন</button>
          <button class="radial-item" data-quick="expense"><span class="ic" style="background:var(--terracotta)">－</span>খরচ যোগ করুন</button>
        </div>
        <button class="fab" id="fabBtn">＋</button>
      </div>`;
  },

  // ---------------------------------------------------------
  // DASHBOARD
  // ---------------------------------------------------------
  renderDashboard() {
    const { accounts, transactions, transfers } = this.state;
    const total = Engine.workspaceTotalBalance(accounts, transactions, transfers);
    const { start, end } = Engine.monthRange();
    const { income, expense } = Engine.periodTotals(transactions, start, end);
    const recent = [...transactions].sort((a, b) => b.date.localeCompare(a.date) || b.created_at - a.created_at).slice(0, 8);
    const hide = this.state.settings.hide_balance;
    const cmp = Engine.dailyComparison(transactions, Engine.iso(new Date()));

    return `
      <div class="balance-hero">
        <button class="eye" id="heroEye">${hide ? "🙈" : "👁️"}</button>
        <div class="label">মোট ব্যালেন্স</div>
        <div class="amount ${hide ? "blur-amt" : ""}">${Engine.format(total)}</div>
        <div class="sub-row">
          <div class="sub">এই মাসের আয়<div class="amount ${hide ? "blur-amt" : ""}">${Engine.format(income)}</div></div>
          <div class="sub">এই মাসের খরচ<div class="amount ${hide ? "blur-amt" : ""}">${Engine.format(expense)}</div></div>
        </div>
      </div>

      <div class="section" style="padding-bottom:0;">
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div style="font-size:11.5px;color:var(--text-dim);">আজকের খরচ বনাম গতকাল</div>
            <div style="font-weight:700;font-size:15px;margin-top:2px;">${Engine.format(cmp.today)} <span style="font-size:12px;color:var(--text-dim);font-weight:400;">vs ${Engine.format(cmp.yesterday)}</span></div>
          </div>
          <div style="text-align:right;">
            ${cmp.pct === null
              ? `<span style="font-size:11.5px;color:var(--text-dim);">গতকালের তথ্য নেই</span>`
              : `<span style="font-size:14px;font-weight:700;color:${cmp.diff > 0 ? "var(--terracotta)" : cmp.diff < 0 ? "var(--emerald-soft)" : "var(--text-dim)"};">${cmp.diff > 0 ? "▲" : cmp.diff < 0 ? "▼" : "–"} ${Math.abs(cmp.pct)}%</span>`}
          </div>
        </div>
      </div>

      <div class="section-title">হিসাব সমূহ</div>
      <div class="section" style="padding-top:0;">
        <div class="tile-grid">
          ${accounts.map((a) => `
            <div class="tile">
              <div class="t-label">${this.accountIcon(a.type)} ${a.name}</div>
              <div class="t-value ${hide ? "blur-amt" : ""}">${Engine.format(Engine.accountBalance(a, transactions, transfers))}</div>
            </div>`).join("") || `<div class="empty" style="grid-column:1/-1;">কোনো হিসাব নেই</div>`}
        </div>
      </div>

      <div class="section-title">সাম্প্রতিক লেনদেন</div>
      <div class="section" style="padding-top:0;">
        ${recent.length ? `<div class="ledger">${recent.map((t) => this.txRowHTML(t)).join("")}</div>`
          : this.emptyState("📭", "এখনো কোনো লেনদেন নেই", "নিচের + বাটনে চাপ দিয়ে প্রথম লেনদেন যোগ করুন")}
      </div>
    `;
  },

  accountIcon(type) {
    return { cash: "💵", bank: "🏦", mfs: "📱", card: "💳", savings: "🐖", custom: "🗂️" }[type] || "💰";
  },
  ACCOUNT_TYPE_LABELS: { cash: "নগদ", bank: "ব্যাংক", mfs: "মোবাইল ব্যাংকিং", card: "কার্ড", savings: "সঞ্চয়", custom: "কাস্টম" },

  categoryById(id) {
    return this.state.categories.find((c) => c.id === id);
  },
  accountById(id) {
    return this.state.accounts.find((a) => a.id === id);
  },
  // #93 — derived purely from actual transaction history (never fabricated): the most
  // recently used categories of the given type, most recent first, deduplicated.
  recentCategoryIds(type, limit = 4) {
    const seen = new Set();
    const ordered = [...this.state.transactions]
      .filter((t) => t.type === type)
      .sort((a, b) => b.created_at - a.created_at);
    const ids = [];
    for (const t of ordered) {
      if (seen.has(t.category_id)) continue;
      seen.add(t.category_id);
      ids.push(t.category_id);
      if (ids.length >= limit) break;
    }
    return ids;
  },
  _recentCategoryChipsHTML(type) {
    const ids = this.recentCategoryIds(type);
    if (!ids.length) return "";
    const cats = ids.map((id) => this.categoryById(id)).filter(Boolean);
    if (!cats.length) return "";
    return `<div class="chip-row" style="padding:0 0 8px;margin:0;">
      <span style="font-size:11px;color:var(--text-dim);align-self:center;white-space:nowrap;">সম্প্রতি ব্যবহৃত:</span>
      ${cats.map((c) => `<button type="button" class="chip" data-recent-cat="${c.id}" style="white-space:nowrap;">${c.icon} ${c.name}</button>`).join("")}
    </div>`;
  },

  txRowHTML(t) {
    const cat = this.categoryById(t.category_id);
    const acc = this.accountById(t.account_id);
    const sign = t.type === "income" ? "+" : "-";
    const cls = t.type === "income" ? "in" : "out";
    return `
      <div class="ledger-row" data-open-tx="${t.id}">
        <div class="icon">${cat?.icon || "💰"}</div>
        <div class="meta">
          <div class="title">${cat?.name || "বিভাগহীন"}</div>
          <div class="subtitle">${acc?.name || ""} · ${this.formatDate(t.date)}${t.note ? " · " + this.escape(t.note) : ""}</div>
        </div>
        <div class="amount ${cls} ${this.state.settings.hide_balance ? "blur-amt" : ""}">${sign}${Engine.format(t.amount, { hideSign: true })}</div>
      </div>`;
  },

  transferRowHTML(tr) {
    const from = this.accountById(tr.from_account_id), to = this.accountById(tr.to_account_id);
    return `
      <div class="ledger-row" data-open-transfer="${tr.id}">
        <div class="icon">🔁</div>
        <div class="meta">
          <div class="title">${from?.name || "?"} → ${to?.name || "?"}</div>
          <div class="subtitle">ট্রান্সফার · ${this.formatDate(tr.date)}${tr.note ? " · " + this.escape(tr.note) : ""}</div>
        </div>
        <div class="amount neutral ${this.state.settings.hide_balance ? "blur-amt" : ""}">${Engine.format(tr.amount, { hideSign: true })}</div>
      </div>`;
  },

  formatDate(iso) {
    const d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString("bn-BD", { day: "numeric", month: "short", year: "numeric" });
  },
  // Numeric date formatting per the profile's date_format preference (#1).
  // Kept separate from formatDate() above (which is the locale-friendly Bengali
  // display used throughout the ledger) so existing screens are unaffected.
  formatDateNumeric(iso) {
    const [y, m, d] = iso.split("-");
    const fmt = this.state.profile.date_format || "DD/MM/YYYY";
    if (fmt === "MM/DD/YYYY") return `${m}/${d}/${y}`;
    if (fmt === "YYYY-MM-DD") return `${y}-${m}-${d}`;
    return `${d}/${m}/${y}`;
  },
  escape(s) {
    const div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  },
  backLink(label = "মডিউল") {
    return `<div class="section" style="padding-bottom:0;"><button data-goto="modules" style="background:none;border:none;color:var(--text-dim);font-size:12.5px;font-weight:600;">← ${label}</button></div>`;
  },
  emptyState(ic, title, sub) {
    return `<div class="empty"><div class="ic">${ic}</div><div style="font-weight:700;color:var(--text)">${title}</div><div style="font-size:12.5px;margin-top:4px;">${sub}</div></div>`;
  },

  // ---------------------------------------------------------
  // TRANSACTIONS SCREEN
  // ---------------------------------------------------------
  renderTransactions() {
    const filter = this.state.txFilter;
    const rows = this._txScreenRows(filter);
    const activeAdvanced = this.state.txDatePreset !== "all" || this.state.txAccountFilter || this.state.txCategoryFilter || this.state.txTagFilter;
    return `
      <div class="section" style="padding-bottom:0;">
        <div style="display:flex;gap:8px;">
          <input type="text" id="txSearchInput" value="${this.escape(this.state.txSearch)}" placeholder="🔍 পরিমাণ, নোট, বিভাগ, হিসাব দিয়ে খুঁজুন..."
            style="flex:1;padding:11px 13px;border:1px solid var(--line);border-radius:11px;background:var(--bg-elev);"/>
          <button class="btn ${activeAdvanced ? "gold" : "outline"} sm" id="advFilterBtn" style="white-space:nowrap;">ফিল্টার${activeAdvanced ? " ●" : ""}</button>
        </div>
      </div>
      <div class="chip-row">
        <button class="chip ${filter === "all" ? "active" : ""}" data-filter="all">সব</button>
        <button class="chip ${filter === "income" ? "active" : ""}" data-filter="income">আয়</button>
        <button class="chip ${filter === "expense" ? "active" : ""}" data-filter="expense">খরচ</button>
        <button class="chip ${filter === "transfer" ? "active" : ""}" data-filter="transfer">ট্রান্সফার</button>
      </div>
      <div class="section">
        ${rows.length
          ? `<div id="txListHost" data-rowcount="${rows.length}"></div>`
          : this.emptyState("📭", "কিছু পাওয়া যায়নি", "ফিল্টার পরিবর্তন করুন বা নতুন লেনদেন যোগ করুন")}
      </div>`;
  },

  _dateRangeForPreset(preset) {
    const today = new Date();
    const iso = (d) => Engine.iso(d);
    switch (preset) {
      case "today": return { from: iso(today), to: iso(today) };
      case "yesterday": { const y = new Date(today); y.setDate(y.getDate() - 1); return { from: iso(y), to: iso(y) }; }
      case "week": { const w = new Date(today); w.setDate(w.getDate() - 6); return { from: iso(w), to: iso(today) }; }
      case "month": { const { start, end } = Engine.monthRange(today); return { from: start, to: end }; }
      case "lastmonth": { const lm = new Date(today.getFullYear(), today.getMonth() - 1, 1); const { start, end } = Engine.monthRange(lm); return { from: start, to: end }; }
      case "year": return { from: `${today.getFullYear()}-01-01`, to: `${today.getFullYear()}-12-31` };
      case "custom": return { from: this.state.txDateFrom || "0000-01-01", to: this.state.txDateTo || "9999-12-31" };
      default: return null;
    }
  },

  _txScreenRows(filter) {
    let rows = [];
    for (const t of this.state.transactions) rows.push({ ...t, _kind: "tx" });
    for (const tr of this.state.transfers) rows.push({ ...tr, _kind: "transfer", type: "transfer" });
    if (filter !== "all") rows = rows.filter((r) => r.type === filter);

    const range = this._dateRangeForPreset(this.state.txDatePreset);
    if (range) rows = rows.filter((r) => r.date >= range.from && r.date <= range.to);
    if (this.state.txAccountFilter) {
      rows = rows.filter((r) => r._kind === "tx" ? r.account_id === this.state.txAccountFilter
        : (r.from_account_id === this.state.txAccountFilter || r.to_account_id === this.state.txAccountFilter));
    }
    if (this.state.txCategoryFilter) {
      rows = rows.filter((r) => r._kind === "tx" && r.category_id === this.state.txCategoryFilter);
    }
    if (this.state.txTagFilter) {
      rows = rows.filter((r) => r._kind === "tx" && (r.tag_ids || []).includes(this.state.txTagFilter));
    }
    const q = this.state.txSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter((r) => {
        const cat = r._kind === "tx" ? this.categoryById(r.category_id) : null;
        const acc = r._kind === "tx" ? this.accountById(r.account_id) : null;
        const fromAcc = r._kind === "transfer" ? this.accountById(r.from_account_id) : null;
        const toAcc = r._kind === "transfer" ? this.accountById(r.to_account_id) : null;
        const haystack = [
          Engine.toTaka(r.amount).toString(), cat?.name, acc?.name, fromAcc?.name, toAcc?.name,
          r.note, r.type, r.date, this.activeWorkspace?.name,
          r._kind === "tx" ? (r.tag_ids || []).map((tid) => this.state.tags.find((t) => t.id === tid)?.name).filter(Boolean).join(" ") : "",
        ].filter(Boolean).join(" ").toLowerCase();
        return haystack.includes(q);
      });
    }
    rows.sort((a, b) => b.date.localeCompare(a.date) || b.created_at - a.created_at);
    return rows;
  },

  mountTxList() {
    const host = document.getElementById("txListHost");
    if (!host) return;
    const rows = this._txScreenRows(this.state.txFilter);
    VirtualList.mount(host, rows, (r) => r._kind === "tx" ? this.txRowHTML(r) : this.transferRowHTML(r));
    // Event delegation — rows are re-painted on scroll, so bind once on the container.
    host.addEventListener("click", (e) => {
      const txEl = e.target.closest("[data-open-tx]");
      const trEl = e.target.closest("[data-open-transfer]");
      if (txEl) this.openTxSheet(null, txEl.dataset.openTx);
      else if (trEl) this.openTransferSheet(trEl.dataset.openTransfer);
    });
  },

  openAdvancedFilterSheet() {
    const presets = [
      ["all", "সব সময়"], ["today", "আজ"], ["yesterday", "গতকাল"], ["week", "এই সপ্তাহ"],
      ["month", "এই মাস"], ["lastmonth", "গত মাস"], ["year", "এই বছর"], ["custom", "কাস্টম রেঞ্জ"],
    ];
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>উন্নত ফিল্টার</h2>
      <form id="advFilterForm">
        <div class="field"><label>সময়কাল</label>
          <select name="preset" id="presetSelect">${presets.map(([v, l]) => `<option value="${v}" ${this.state.txDatePreset === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div id="customRangeFields" style="${this.state.txDatePreset === "custom" ? "" : "display:none;"}">
          <div class="field"><label>শুরুর তারিখ</label><input type="date" name="date_from" value="${this.state.txDateFrom}"/></div>
          <div class="field"><label>শেষের তারিখ</label><input type="date" name="date_to" value="${this.state.txDateTo}"/></div>
        </div>
        <div class="field"><label>হিসাব</label>
          <select name="account_id"><option value="">সব হিসাব</option>${this.state.accounts.map((a) => `<option value="${a.id}" ${this.state.txAccountFilter === a.id ? "selected" : ""}>${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>বিভাগ</label>
          <select name="category_id"><option value="">সব বিভাগ</option>${this.state.categories.map((c) => `<option value="${c.id}" ${this.state.txCategoryFilter === c.id ? "selected" : ""}>${c.icon} ${c.name}</option>`).join("")}</select></div>
        ${this.state.tags.length ? `<div class="field"><label>ট্যাগ</label>
          <select name="tag_id"><option value="">সব ট্যাগ</option>${this.state.tags.map((t) => `<option value="${t.id}" ${this.state.txTagFilter === t.id ? "selected" : ""}>${this.escape(t.name)}</option>`).join("")}</select></div>` : ""}
        <button class="btn block" type="submit">ফিল্টার প্রয়োগ করুন</button>
        <button type="button" class="btn outline block" id="clearFilterBtn" style="margin-top:10px;">ফিল্টার মুছুন</button>
      </form>`);
    document.getElementById("presetSelect").addEventListener("change", (e) => {
      document.getElementById("customRangeFields").style.display = e.target.value === "custom" ? "" : "none";
    });
    document.getElementById("advFilterForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      this.state.txDatePreset = fd.get("preset");
      this.state.txDateFrom = fd.get("date_from") || "";
      this.state.txDateTo = fd.get("date_to") || "";
      this.state.txAccountFilter = fd.get("account_id") || "";
      this.state.txCategoryFilter = fd.get("category_id") || "";
      this.state.txTagFilter = fd.get("tag_id") || "";
      this.closeSheet();
      this.render();
    });
    document.getElementById("clearFilterBtn").addEventListener("click", () => {
      this.state.txDatePreset = "all"; this.state.txDateFrom = ""; this.state.txDateTo = "";
      this.state.txAccountFilter = ""; this.state.txCategoryFilter = ""; this.state.txTagFilter = "";
      this.closeSheet();
      this.render();
    });
  },

  // ---------------------------------------------------------
  // BUDGETS SCREEN
  // ---------------------------------------------------------
  renderBudgets() {
    const { start, end } = Engine.monthRange();
    const budgets = this.state.budgets.filter((b) => b.period_start === start);
    const badgeFor = (pct, over) => {
      if (over) return { text: "অতিক্রম করেছে", cls: "danger" };
      if (pct >= 100) return { text: "১০০% ব্যবহৃত", cls: "danger" };
      if (pct >= 90) return { text: "৯০% সতর্কতা", cls: "gold" };
      if (pct >= 80) return { text: "৮০% সতর্কতা", cls: "gold" };
      return null;
    };
    return `
      <div class="section">
        <button class="btn gold block" id="addBudgetBtn">+ নতুন বাজেট (${this.formatDate(start).split(" ").slice(1).join(" ")})</button>
      </div>
      <div class="section" style="padding-top:0; display:flex; flex-direction:column; gap:10px;">
        ${budgets.length ? budgets.map((b) => {
          const cat = this.categoryById(b.category_id);
          const p = Engine.budgetProgress(b, this.state.transactions);
          const badge = badgeFor(p.pct, p.over);
          return `
          <div class="card" data-open-budget="${b.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <div style="font-weight:700;">${cat?.icon || "🎯"} ${cat?.name || "বিভাগ"}</div>
              <div style="font-size:12.5px;color:var(--text-dim);">${Engine.format(p.spent)} / ${Engine.format(b.amount)}</div>
            </div>
            <div class="progress ${p.over ? "over" : ""}"><div style="width:${Math.min(100, p.pct)}%"></div></div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;">
              <span style="font-size:11.5px;color:${p.over ? "var(--terracotta)" : "var(--text-dim)"};">${p.pct}% ব্যবহৃত</span>
              ${badge ? `<span class="chip ${badge.cls === "danger" ? "active" : ""}" style="font-size:10.5px;padding:3px 10px;${badge.cls === "gold" ? "background:var(--gold);color:#241b06;border-color:var(--gold);" : ""}">${badge.text}</span>` : ""}
            </div>
          </div>`;
        }).join("") : this.emptyState("🎯", "এই মাসে কোনো বাজেট নেই", "একটি বিভাগের জন্য মাসিক বাজেট সেট করুন")}
      </div>`;
  },

  bind_budgets() {
    const { start } = Engine.monthRange();
    const budgets = this.state.budgets.filter((b) => b.period_start === start);
    const overCount = budgets.filter((b) => Engine.budgetProgress(b, this.state.transactions).over).length;
    if (overCount > 0 && this._lastBudgetOverToast !== start) {
      this._lastBudgetOverToast = start;
      this.toast(`${overCount}টি বাজেট এই মাসে অতিক্রম করেছে`);
    }
  },

  bind_settings() {
    const autoLockSelect = document.getElementById("autoLockSelect");
    if (autoLockSelect) autoLockSelect.addEventListener("change", async (e) => {
      this.state.settings.auto_lock = e.target.value;
      await this.saveSettings();
      this.toast("অটো-লক আপডেট হয়েছে");
    });
    // Honest capability check — never assume support, never fake a result.
    const statusEl = document.getElementById("biometricStatus");
    const actionWrap = document.getElementById("biometricActionWrap");
    if (statusEl) {
      if (window.PublicKeyCredential && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) {
        PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
          .then((avail) => {
            if (!avail) {
              statusEl.textContent = "❌ এই ডিভাইসে বায়োমেট্রিক হার্ডওয়্যার পাওয়া যায়নি";
              return;
            }
            if (this.state.settings.biometric_enabled) {
              statusEl.textContent = "✅ ফিঙ্গারপ্রিন্ট/ফেস দিয়ে আনলক চালু আছে";
              if (actionWrap) actionWrap.innerHTML = `<button class="btn outline sm" id="disableBioBtn">বায়োমেট্রিক আনলক বন্ধ করুন</button>`;
            } else if (this.state.settings.lock_method && this.state.settings.lock_method !== "none") {
              statusEl.textContent = "✅ এই ডিভাইসে বায়োমেট্রিক হার্ডওয়্যার শনাক্ত হয়েছে";
              if (actionWrap) actionWrap.innerHTML = `<button class="btn gold sm" id="enableBioBtn">🔓 ফিঙ্গারপ্রিন্ট/ফেস দিয়ে আনলক চালু করুন</button>`;
            } else {
              statusEl.textContent = "✅ বায়োমেট্রিক হার্ডওয়্যার শনাক্ত হয়েছে — চালু করতে প্রথমে একটি লক পদ্ধতি (পিন/পাসওয়ার্ড/প্যাটার্ন) সেট করুন";
            }
            this.bindBiometricButtons();
          })
          .catch(() => { statusEl.textContent = "❌ বায়োমেট্রিক সাপোর্ট যাচাই করা যায়নি"; });
      } else {
        statusEl.textContent = "❌ এই ব্রাউজার/ডিভাইসে বায়োমেট্রিক প্ল্যাটফর্ম সমর্থিত নয় (Platform Limited)";
      }
    }
  },

  bindBiometricButtons() {
    const enableBtn = document.getElementById("enableBioBtn");
    if (enableBtn) enableBtn.addEventListener("click", async () => {
      const ok = await this.registerBiometric();
      if (ok) { this.toast("বায়োমেট্রিক আনলক চালু হয়েছে"); this.render(); }
    });
    const disableBtn = document.getElementById("disableBioBtn");
    if (disableBtn) disableBtn.addEventListener("click", async () => {
      await this.disableBiometric();
      this.toast("বায়োমেট্রিক আনলক বন্ধ হয়েছে");
      this.render();
    });
  },

  // ---- WebAuthn platform authenticator (#2C) — real registration/assertion, never faked ----
  async registerBiometric() {
    if (!this.state.settings.lock_method || this.state.settings.lock_method === "none") { this.toast("প্রথমে একটি লক পদ্ধতি (পিন/পাসওয়ার্ড/প্যাটার্ন) চালু করুন"); return false; }
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userId = crypto.getRandomValues(new Uint8Array(16));
      const cred = await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: "হিসাবঘর" },
          user: { id: userId, name: "hishabghor-user", displayName: "হিসাবঘর ব্যবহারকারী" },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
          authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" },
          timeout: 60000,
          attestation: "none",
        },
      });
      if (!cred) return false;
      this.state.settings.biometric_credential_id = this.bufToB64(cred.rawId);
      this.state.settings.biometric_enabled = true;
      await this.saveSettings();
      return true;
    } catch (err) {
      this.toast("বায়োমেট্রিক নিবন্ধন ব্যর্থ হয়েছে বা বাতিল করা হয়েছে");
      return false;
    }
  },
  async authenticateBiometric() {
    if (!this.state.settings.biometric_credential_id) return false;
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const credId = this.b64ToBuf(this.state.settings.biometric_credential_id);
      const assertion = await navigator.credentials.get({
        publicKey: {
          challenge,
          allowCredentials: [{ id: credId, type: "public-key" }],
          userVerification: "required",
          timeout: 60000,
        },
      });
      return !!assertion;
    } catch (err) {
      return false;
    }
  },
  async disableBiometric() {
    this.state.settings.biometric_enabled = false;
    this.state.settings.biometric_credential_id = null;
    await this.saveSettings();
  },

  // ---------------------------------------------------------
  // ACCOUNTS SCREEN
  // ---------------------------------------------------------
  renderAccounts() {
    const { accounts, transactions, transfers } = this.state;
    return `
      <div class="section">
        <button class="btn gold block" id="addAccountBtn">+ নতুন হিসাব যোগ করুন</button>
      </div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${accounts.map((a) => `
            <div class="ledger-row">
              <div class="icon">${this.accountIcon(a.type)}</div>
              <div class="meta" data-open-account="${a.id}">
                <div class="title">${a.name}</div>
                <div class="subtitle">${this.ACCOUNT_TYPE_LABELS[a.type] || a.type}</div>
              </div>
              <button class="btn sm outline" data-open-statement="${a.id}" style="margin-right:8px;">স্টেটমেন্ট</button>
              <div class="amount neutral ${this.state.settings.hide_balance ? "blur-amt" : ""}">${Engine.format(Engine.accountBalance(a, transactions, transfers))}</div>
            </div>`).join("") || ""}
        </div>
      </div>
      <div class="section-title">বিভাগ (Categories)</div>
      <div class="section" style="padding-top:0;">
        <button class="btn outline block" id="manageCatBtn">বিভাগ পরিচালনা করুন</button>
      </div>
      <div class="section-title">ট্যাগ (Tags)</div>
      <div class="section" style="padding-top:0;">
        <button class="btn outline block" id="manageTagsBtn">ট্যাগ পরিচালনা করুন</button>
      </div>`;
  },

  // ---------------------------------------------------------
  // SETTINGS SCREEN
  // ---------------------------------------------------------
  renderSettings() {
    const s = this.state.settings;
    const p = this.state.profile;
    return `
      <div class="section">
        <div class="ledger" style="margin-bottom:14px;" data-open-profile="1">
          <div class="ledger-row" id="profileEntryRow">
            <div class="icon">${p.picture ? `<img src="${p.picture}" style="width:100%;height:100%;object-fit:cover;border-radius:11px;"/>` : "👤"}</div>
            <div class="meta"><div class="title">${p.full_name || "প্রোফাইল সেট করুন"}</div><div class="subtitle">${p.occupation || p.phone || "ট্যাপ করুন প্রোফাইল দেখতে/সম্পাদনা করতে"}</div></div>
            <div style="color:var(--text-dim);">›</div>
          </div>
        </div>
        <div class="section-title" style="margin-top:0;">ওয়ার্কস্পেস</div>
        <div class="ledger" style="margin-bottom:14px;">
          ${this.state.workspaces.map((w) => {
            const t = this.WORKSPACE_TYPES[w.type] || {};
            return `<div class="ledger-row" data-switch-ws="${w.id}">
              <div class="icon">${t.icon || "🏠"}</div>
              <div class="meta"><div class="title">${w.name}</div><div class="subtitle">${t.label || w.type}</div></div>
              <div>${w.id === this.state.activeWorkspaceId ? "✅" : ""}</div>
            </div>`;
          }).join("")}
        </div>
        <button class="btn outline block" id="addWsBtn">+ নতুন ওয়ার্কস্পেস</button>

        <div class="section-title">চেহারা</div>
        <div class="seg" style="margin-bottom:14px;">
          <button data-theme="light" class="${s.theme === "light" ? "active" : ""}">লাইট</button>
          <button data-theme="dark" class="${s.theme === "dark" ? "active" : ""}">ডার্ক</button>
          <button data-theme="system" class="${s.theme === "system" ? "active" : ""}">সিস্টেম</button>
        </div>

        <div class="section-title">নিরাপত্তা</div>
        <div class="card" style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px;">
          <button class="btn outline block" id="lockMethodBtn">${this.LOCK_METHOD_LABELS[s.lock_method || "none"] === "বন্ধ" ? "লক চালু করুন" : `লক পদ্ধতি: ${this.LOCK_METHOD_LABELS[s.lock_method]} — পরিবর্তন/বন্ধ করুন`}</button>
          ${s.lock_method && s.lock_method !== "none" ? `<div class="field" style="margin:0;"><label>অটো-লক</label>
            <select id="autoLockSelect">${Object.entries(this.AUTO_LOCK_LABELS).map(([k, v]) => `<option value="${k}" ${(s.auto_lock || "never") === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>`
            : `<div style="font-size:12px;color:var(--text-dim);">লক চালু করলে অটো-লক টাইমার সেট করা যাবে</div>`}
          <label style="display:flex;align-items:center;gap:10px;font-size:13.5px;">
            <input type="checkbox" id="hideBalToggle" ${s.hide_balance ? "checked" : ""}/> সবসময় ব্যালেন্স লুকান
          </label>
          <div id="biometricStatus" style="font-size:12px;color:var(--text-dim);">🔍 বায়োমেট্রিক সাপোর্ট পরীক্ষা করা হচ্ছে...</div>
          <div id="biometricActionWrap"></div>
        </div>

        <div class="section-title">ডেটা</div>
        <div class="card" style="display:flex;flex-direction:column;gap:10px;">
          <button class="btn gold block" id="exportEncBtn" style="justify-content:flex-start;text-align:left;">
            <span style="font-size:20px;margin-right:10px;">🔒</span>
            <span>
              <div style="font-weight:700;">এনক্রিপ্টেড ব্যাকআপ ডাউনলোড করুন</div>
              <div style="font-size:11px;font-weight:400;opacity:.85;">সুপারিশকৃত — একটি পাসওয়ার্ড দিয়ে সুরক্ষিত থাকবে</div>
            </span>
          </button>
          <button class="btn outline block" id="exportJsonBtn" style="justify-content:flex-start;text-align:left;">
            <span style="font-size:20px;margin-right:10px;">📥</span>
            <span>
              <div style="font-weight:700;">সম্পূর্ণ ব্যাকআপ ডাউনলোড করুন</div>
              <div style="font-size:11px;color:var(--text-dim);">সব হিসাব, লেনদেন ও সেটিংস — পাসওয়ার্ড ছাড়া</div>
            </span>
          </button>
          <button class="btn outline block" id="exportCsvBtn" style="justify-content:flex-start;text-align:left;">
            <span style="font-size:20px;margin-right:10px;">📊</span>
            <span>
              <div style="font-weight:700;">লেনদেনের তালিকা ডাউনলোড করুন</div>
              <div style="font-size:11px;color:var(--text-dim);">এক্সেল বা স্প্রেডশিট অ্যাপে খোলা যাবে</div>
            </span>
          </button>
          <label class="btn outline block" style="cursor:pointer;justify-content:flex-start;text-align:left;">
            <span style="font-size:20px;margin-right:10px;">📤</span>
            <span>
              <div style="font-weight:700;">আগের ব্যাকআপ থেকে পুনরুদ্ধার করুন</div>
              <div style="font-size:11px;color:var(--text-dim);">আপনার ডাউনলোড করা ব্যাকআপ ফাইল বেছে নিন</div>
            </span>
            <input type="file" id="importFile" accept="application/json,.habackup" class="hidden"/>
          </label>
        </div>
        <p style="font-size:11px;color:var(--text-dim);margin-top:10px;line-height:1.6;">
          📄 পিডিএফ আকারে ডাউনলোডের ব্যবস্থা এখনো যুক্ত করা হয়নি। উপরের অপশনগুলো ব্যাকআপ ফাইল বা স্প্রেডশিট ফরম্যাটে ডাউনলোড হয় — পিডিএফ নয়।
        </p>
        <p style="font-size:11.5px;color:var(--text-dim);margin-top:14px;text-align:center;">
          হিসাবঘর · সম্পূর্ণ অফলাইন · কোনো থার্ড-পার্টি অ্যানালিটিক্স নেই
        </p>
      </div>`;
  },

  // ---------------------------------------------------------
  // 👤 PROFILE (#1) — local-only, no cloud sync
  // ---------------------------------------------------------
  CURRENCIES: { BDT: "৳ টাকা (BDT)", USD: "$ ডলার (USD)", EUR: "€ ইউরো (EUR)", GBP: "£ পাউন্ড (GBP)", INR: "₹ রুপি (INR)" },
  DATE_FORMATS: { "DD/MM/YYYY": "DD/MM/YYYY", "MM/DD/YYYY": "MM/DD/YYYY", "YYYY-MM-DD": "YYYY-MM-DD" },

  renderProfile() {
    const p = this.state.profile;
    return `
      ${this.backLink("সেটিংস")}
      <div class="section" style="text-align:center;">
        <div style="position:relative;display:inline-block;">
          <div style="width:96px;height:96px;border-radius:50%;overflow:hidden;background:var(--bg-elev);border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font-size:40px;margin:0 auto;">
            ${p.picture ? `<img id="profilePicPreview" src="${p.picture}" style="width:100%;height:100%;object-fit:cover;"/>` : `<span id="profilePicPreview">👤</span>`}
          </div>
        </div>
        <div style="display:flex;gap:8px;justify-content:center;margin-top:12px;">
          <label class="btn sm outline" style="cursor:pointer;">📷 ছবি পরিবর্তন
            <input type="file" id="profilePicInput" accept="image/*" class="hidden"/>
          </label>
          ${p.picture ? `<button class="btn sm danger" id="removeProfilePicBtn">ছবি মুছুন</button>` : ""}
        </div>
      </div>
      <div class="section">
        <form id="profileForm">
          <div class="field"><label>পূর্ণ নাম</label><input required type="text" name="full_name" value="${this.escape(p.full_name)}"/></div>
          <div class="field"><label>ফোন</label><input type="tel" name="phone" value="${this.escape(p.phone)}" placeholder="01XXXXXXXXX"/></div>
          <div class="field"><label>ইমেইল</label><input type="email" name="email" value="${this.escape(p.email)}"/></div>
          <div class="field"><label>ঠিকানা</label><input type="text" name="address" value="${this.escape(p.address)}"/></div>
          <div class="field"><label>পেশা</label><input type="text" name="occupation" value="${this.escape(p.occupation)}"/></div>
          <div class="field"><label>মুদ্রা (Currency)</label>
            <select name="currency">${Object.entries(this.CURRENCIES).map(([k, v]) => `<option value="${k}" ${p.currency === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
          <div class="field"><label>ভাষা (Language)</label>
            <select name="language"><option value="bn" ${p.language === "bn" ? "selected" : ""}>বাংলা</option><option value="en" ${p.language === "en" ? "selected" : ""}>English</option></select>
            <div style="font-size:11px;color:var(--text-dim);margin-top:4px;">এই মুহূর্তে শুধু সংরক্ষিত হয় — সম্পূর্ণ অ্যাপ এখনো বাংলায় থাকবে (ভাষা পরিবর্তনের ফিচার এখনো অসম্পূর্ণ)</div></div>
          <div class="field"><label>তারিখের ফরম্যাট</label>
            <select name="date_format">${Object.entries(this.DATE_FORMATS).map(([k, v]) => `<option value="${k}" ${p.date_format === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
          <div id="profileFormError" style="color:var(--terracotta);font-size:12.5px;margin-bottom:10px;"></div>
          <button class="btn gold block" type="submit">সংরক্ষণ করুন</button>
        </form>
      </div>`;
  },

  bind_profile() {
    const picInput = document.getElementById("profilePicInput");
    if (picInput) picInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) { this.toast("ছবির আকার ৫MB এর কম হতে হবে"); return; }
      const reader = new FileReader();
      reader.onload = async () => {
        // Downscale to keep the profile record small (uses the same canvas approach as khata photos).
        const img = new Image();
        img.onload = async () => {
          const maxDim = 400;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = img.width * scale; canvas.height = img.height * scale;
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          this.state.profile.picture = canvas.toDataURL("image/jpeg", 0.85);
          await this.saveProfile();
          this.render();
          this.toast("প্রোফাইল ছবি সংরক্ষণ হয়েছে");
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
    const removeBtn = document.getElementById("removeProfilePicBtn");
    if (removeBtn) removeBtn.addEventListener("click", async () => {
      this.state.profile.picture = "";
      await this.saveProfile();
      this.render();
      this.toast("প্রোফাইল ছবি মুছে ফেলা হয়েছে");
    });
    const form = document.getElementById("profileForm");
    if (form) form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const email = fd.get("email").trim();
      const errEl = document.getElementById("profileFormError");
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errEl.textContent = "সঠিক ইমেইল ঠিকানা দিন";
        return;
      }
      const phone = fd.get("phone").trim();
      if (phone && !/^[0-9+\-\s]{6,20}$/.test(phone)) {
        errEl.textContent = "সঠিক ফোন নম্বর দিন";
        return;
      }
      errEl.textContent = "";
      Object.assign(this.state.profile, {
        full_name: fd.get("full_name").trim(),
        phone, email,
        address: fd.get("address").trim(),
        occupation: fd.get("occupation").trim(),
        currency: fd.get("currency"),
        language: fd.get("language"),
        date_format: fd.get("date_format"),
      });
      await this.saveProfile();
      this.state.route = "settings";
      this.render();
      this.toast("প্রোফাইল সংরক্ষণ হয়েছে");
    });
  },

  // ===========================================================
  // EVENT BINDING
  // ===========================================================
  bindGlobalEvents() {
    window.addEventListener("hashchange", () => {});
  },

  bindScreenEvents() {
    const root = document.getElementById("app");

    root.querySelectorAll("[data-nav]").forEach((el) =>
      el.addEventListener("click", () => { this.state.route = el.dataset.nav; this.render(); })
    );

    const fab = document.getElementById("fabBtn");
    const radial = document.getElementById("radialMenu");
    const scrim = document.getElementById("scrim");
    if (fab) {
      fab.addEventListener("click", () => {
        fab.classList.toggle("open");
        radial.classList.toggle("open");
        scrim.classList.toggle("open");
      });
      scrim.addEventListener("click", () => { fab.classList.remove("open"); radial.classList.remove("open"); scrim.classList.remove("open"); });
    }
    root.querySelectorAll("[data-quick]").forEach((el) =>
      el.addEventListener("click", () => {
        fab.classList.remove("open"); radial.classList.remove("open"); scrim.classList.remove("open");
        const kind = el.dataset.quick;
        if (kind === "transfer") this.openTransferSheet();
        else this.openTxSheet(kind);
      })
    );

    const hideBalBtn = document.getElementById("hideBalBtn");
    if (hideBalBtn) hideBalBtn.addEventListener("click", () => this.toggleHideBalance());
    const heroEye = document.getElementById("heroEye");
    if (heroEye) heroEye.addEventListener("click", () => this.toggleHideBalance());

    const settingsBtn = document.getElementById("settingsBtn");
    if (settingsBtn) settingsBtn.addEventListener("click", () => { this.state.route = "settings"; this.render(); });

    const wsPill = document.getElementById("wsPillBtn");
    if (wsPill) wsPill.addEventListener("click", () => { this.state.route = "settings"; this.render(); });

    const profileEntryRow = document.getElementById("profileEntryRow");
    if (profileEntryRow) profileEntryRow.addEventListener("click", () => { this.state.route = "profile"; this.render(); });

    root.querySelectorAll("[data-open-tx]").forEach((el) =>
      el.addEventListener("click", () => this.openTxSheet(null, el.dataset.openTx))
    );
    root.querySelectorAll("[data-open-transfer]").forEach((el) =>
      el.addEventListener("click", () => this.openTransferSheet(el.dataset.openTransfer))
    );
    root.querySelectorAll("[data-filter]").forEach((el) =>
      el.addEventListener("click", () => { this.state.txFilter = el.dataset.filter; this.render(); })
    );
    const txSearchInput = document.getElementById("txSearchInput");
    if (txSearchInput) {
      txSearchInput.addEventListener("input", (e) => {
        this.state.txSearch = e.target.value;
        const host = document.getElementById("txListHost")?.parentElement;
        this.render();
        // restore focus + cursor position since render() rebuilds the input
        const newInput = document.getElementById("txSearchInput");
        if (newInput) { newInput.focus(); newInput.setSelectionRange(newInput.value.length, newInput.value.length); }
      });
    }
    const advFilterBtn = document.getElementById("advFilterBtn");
    if (advFilterBtn) advFilterBtn.addEventListener("click", () => this.openAdvancedFilterSheet());
    root.querySelectorAll("[data-open-account]").forEach((el) =>
      el.addEventListener("click", () => this.openAccountSheet(el.dataset.openAccount))
    );
    root.querySelectorAll("[data-open-statement]").forEach((el) =>
      el.addEventListener("click", (e) => { e.stopPropagation(); this.openStatementSheet(el.dataset.openStatement); })
    );
    const addAcc = document.getElementById("addAccountBtn");
    if (addAcc) addAcc.addEventListener("click", () => this.openAccountSheet());
    const manageCat = document.getElementById("manageCatBtn");
    if (manageCat) manageCat.addEventListener("click", () => this.openCategorySheet());
    const manageTags = document.getElementById("manageTagsBtn");
    if (manageTags) manageTags.addEventListener("click", () => this.openTagsSheet());

    const addBudget = document.getElementById("addBudgetBtn");
    if (addBudget) addBudget.addEventListener("click", () => this.openBudgetSheet());
    root.querySelectorAll("[data-open-budget]").forEach((el) =>
      el.addEventListener("click", () => this.openBudgetSheet(el.dataset.openBudget))
    );

    root.querySelectorAll("[data-switch-ws]").forEach((el) =>
      el.addEventListener("click", () => this.switchWorkspace(el.dataset.switchWs))
    );
    const addWs = document.getElementById("addWsBtn");
    if (addWs) addWs.addEventListener("click", () => this.openWorkspaceSheet());

    root.querySelectorAll("[data-theme]").forEach((el) =>
      el.addEventListener("click", async () => {
        this.state.settings.theme = el.dataset.theme;
        await this.saveSettings();
        this.applyTheme();
        this.render();
      })
    );
    const lockMethodBtn = document.getElementById("lockMethodBtn");
    if (lockMethodBtn) lockMethodBtn.addEventListener("click", () => this.openLockMethodSheet());
    const hideBalToggle = document.getElementById("hideBalToggle");
    if (hideBalToggle) hideBalToggle.addEventListener("change", async (e) => {
      this.state.settings.hide_balance = e.target.checked;
      await this.saveSettings();
      this.render();
    });

    const exportJson = document.getElementById("exportJsonBtn");
    if (exportJson) exportJson.addEventListener("click", () => this.exportJSON());
    const exportCsv = document.getElementById("exportCsvBtn");
    if (exportCsv) exportCsv.addEventListener("click", () => this.exportCSV());
    const exportEnc = document.getElementById("exportEncBtn");
    if (exportEnc) exportEnc.addEventListener("click", () => this.openEncryptedExportSheet());
    const importFile = document.getElementById("importFile");
    if (importFile) importFile.addEventListener("change", (e) => this.handleImportFile(e.target.files[0]));

    root.querySelectorAll("[data-goto]").forEach((el) =>
      el.addEventListener("click", () => { this.state.route = el.dataset.goto; this.render(); })
    );

    if (this.state.route === "transactions") this.mountTxList();
    const hook = this["bind_" + this.state.route];
    if (typeof hook === "function") hook.call(this);
  },

  // ---------------------------------------------------------
  // MODULES HUB — workspace-type-aware tool list
  // ---------------------------------------------------------
  renderModules() {
    const ws = this.activeWorkspace;
    const common = [
      ["photos", "📸", "খাতা ছবি", "কাগজের খাতার ছবি তুলে মাস/বছর অনুযায়ী সংরক্ষণ করুন"],
      ["reports", "📊", "রিপোর্ট ও চার্ট", "আয়-ব্যয়ের গ্রাফ দেখুন, প্রিন্ট বা এক্সপোর্ট করুন"],
      ["weeklyreport", "📅", "সাপ্তাহিক রিপোর্ট", "গত ৭ দিনের আয়-ব্যয়ের বিস্তারিত"],
      ["yearlyreport", "🗓️", "বার্ষিক রিপোর্ট", "মাস অনুযায়ী বার্ষিক বিশ্লেষণ"],
      ["notes", "📝", "নোট", "লেনদেন বা ওয়ার্কস্পেস সংক্রান্ত নোট রাখুন"],
      ["savingsgoals", "🎯", "সঞ্চয় লক্ষ্য", "সঞ্চয়ের লক্ষ্য নির্ধারণ ও অগ্রগতি দেখুন"],
      ["debts", "🤝", "দেনা-পাওনা", "কার কাছে পাওনা, কাকে দেনা তার হিসাব"],
      ["bills", "🧾", "বিল ব্যবস্থাপনা", "বিদ্যুৎ, পানি, ইন্টারনেট ইত্যাদি বিল ট্র্যাক করুন"],
      ["recurring", "🔁", "রিকারিং লেনদেন", "প্রতিদিন/সপ্তাহ/মাস/বছর স্বয়ংক্রিয় লেনদেন তৈরি হবে"],
      ["templates", "⚡", "লেনদেন টেমপ্লেট", "এক ট্যাপে বারবার ব্যবহৃত লেনদেন যোগ করুন"],
      ["auditlog", "🕵️", "অডিট লগ", "কে কখন কী পরিবর্তন করেছে তার ইতিহাস"],
      ["globalsearch", "🔎", "সব জায়গায় খুঁজুন", "লেনদেন, হিসাব, বিভাগ, নোট — সবকিছুতে একসাথে খুঁজুন"],
      ["privacy", "🛡️", "প্রাইভেসি ড্যাশবোর্ড", "আপনার ডেটা কোথায় থাকে ও কীভাবে সুরক্ষিত তা দেখুন"],
    ];
    const community = [
      ["funds", "🕌", "ফান্ড", "জেনারেল, যাকাত, সদকা ফান্ড পরিচালনা"],
      ["donations", "🤲", "দান / অনুদান", "নাম প্রকাশ্য বা বেনামী দান রেকর্ড করুন"],
      ["salaries", "👥", "বেতন", "কর্মচারীদের মাসিক বেতন ব্যবস্থাপনা"],
      ["approvals", "✅", "খরচ অনুমোদন", "ব্যয় অনুমোদনের অপেক্ষায় থাকা তালিকা"],
    ];
    const shop = [
      ["inventory", "📦", "স্টক / পণ্য", "পণ্যের তালিকা ও মজুদ পরিমাণ"],
      ["sales", "🧾", "বিক্রয়", "বিক্রয় রেকর্ড করুন, স্টক স্বয়ংক্রিয় কমবে"],
      ["purchases", "🛒", "ক্রয়", "সরবরাহকারীর কাছ থেকে ক্রয় রেকর্ড করুন"],
      ["ledger", "📒", "গ্রাহক/সরবরাহকারী হিসাব", "কার কাছে কত পাওনা/দেনা দেখুন"],
    ];
    const hostel = [
      ["residents", "🧑‍🎓", "ছাত্র/ছাত্রী", "থাকার তথ্য, রুম/সিট ও অভিভাবকের যোগাযোগ ব্যবস্থাপনা"],
      ["hostelfees", "🛏️", "সিট ভাড়া আদায়", "মাসিক সিট ভাড়া/খাবার ফি সংগ্রহ ও বকেয়া ট্র্যাক করুন"],
    ];
    let tiles = [...common];
    if (["madrasa", "mosque", "school"].includes(ws?.type)) tiles = [...community, ...common];
    if (ws?.type === "shop") tiles = [...shop, ...common];
    if (ws?.type === "hostel") tiles = [...hostel, ...common];

    return `
      <div class="section">
        <div class="tile-grid">
          ${tiles.map(([route, ic, title, sub]) => `
            <button class="tile" style="text-align:left;" data-goto="${route}">
              <div style="font-size:22px;margin-bottom:6px;">${ic}</div>
              <div class="t-value" style="font-size:14px;">${title}</div>
              <div class="t-label" style="margin-top:4px;line-height:1.4;">${sub}</div>
            </button>`).join("")}
        </div>
      </div>`;
  },


  // ---------------------------------------------------------
  // Small shared helpers used across modules
  // ---------------------------------------------------------
  async getOrCreateCategory(name, type, icon) {
    let cat = this.state.categories.find((c) => c.name === name && c.type === type);
    if (cat) return cat;
    cat = await Repo.categories.put({ workspace_id: this.state.activeWorkspaceId, name, type, icon });
    this.state.categories.push(cat);
    return cat;
  },
  membersByRole(role) {
    return this.state.members.filter((m) => m.role === role);
  },
  monthLabel(dateObj = new Date()) {
    return dateObj.toLocaleDateString("bn-BD", { month: "long", year: "numeric" });
  },

  // ---------------------------------------------------------
  // 📸 KHATA PHOTOS — capture, rotate, brightness/contrast enhance, crop
  // ---------------------------------------------------------
  renderPhotos() {
    const groups = {};
    for (const d of this.state.documents) {
      const key = `${d.year}-${String(d.month).padStart(2, "0")}`;
      (groups[key] = groups[key] || []).push(d);
    }
    const keys = Object.keys(groups).sort().reverse();
    return `
      ${this.backLink()}
      <div class="section">
        <label class="btn gold block" style="text-align:center;cursor:pointer;">
          📷 নতুন খাতার ছবি তুলুন
          <input type="file" id="photoCapture" accept="image/*" capture="environment" class="hidden"/>
        </label>
      </div>
      <div class="section" style="padding-top:0;">
        ${keys.length ? keys.map((k) => {
          const [y, m] = k.split("-");
          const label = new Date(+y, +m - 1, 1).toLocaleDateString("bn-BD", { month: "long", year: "numeric" });
          return `
          <div class="section-title" style="margin-left:0;">${label}</div>
          <div class="photo-grid" style="margin-bottom:16px;">
            ${groups[k].map((d) => `<img class="photo-thumb" src="${d.dataUrl}" data-view-photo="${d.id}"/>`).join("")}
          </div>`;
        }).join("") : this.emptyState("📸", "কোনো খাতার ছবি নেই", "ক্যামেরা দিয়ে খাতার পাতার ছবি তুলে সংরক্ষণ করুন")}
      </div>`;
  },

  bind_photos() {
    const input = document.getElementById("photoCapture");
    if (input) input.addEventListener("change", (e) => this.openPhotoEditor(e.target.files[0]));
    document.querySelectorAll("[data-view-photo]").forEach((el) =>
      el.addEventListener("click", () => this.openPhotoViewer(el.dataset.viewPhoto))
    );
  },

  openPhotoEditor(file) {
    if (!file) return;
    const html = `
      <div class="sheet-handle"></div>
      <h2>ছবি সম্পাদনা করুন</h2>
      <div class="photo-editor"><canvas id="photoCanvas"></canvas>
        <div class="crop-box" id="cropBox"></div>
      </div>
      <div class="range-row"><span>উজ্জ্বলতা</span><input type="range" id="rngBright" min="50" max="150" value="100"/></div>
      <div class="range-row"><span>কনট্রাস্ট</span><input type="range" id="rngContrast" min="50" max="150" value="100"/></div>
      <div class="range-row"><span>ক্রপ প্রস্থ</span><input type="range" id="rngCropW" min="20" max="100" value="100"/></div>
      <div class="range-row"><span>ক্রপ উচ্চতা</span><input type="range" id="rngCropH" min="20" max="100" value="100"/></div>
      <div style="display:flex;gap:8px;margin-top:14px;">
        <button class="btn outline" id="rotateBtn" type="button">⟳ ঘোরান</button>
        <button class="btn gold block" id="savePhotoBtn" type="button">সংরক্ষণ করুন</button>
      </div>`;
    this.openSheet(html);

    const img = new Image();
    const reader = new FileReader();
    reader.onload = () => (img.src = reader.result);
    reader.readAsDataURL(file);

    let rotation = 0;
    let cropW = 100, cropH = 100;
    const canvas = document.getElementById("photoCanvas");
    const ctx = canvas.getContext("2d");
    const cropBox = document.getElementById("cropBox");

    const draw = () => {
      const swap = rotation % 180 !== 0;
      const w = swap ? img.height : img.width;
      const h = swap ? img.width : img.height;
      canvas.width = w; canvas.height = h;
      ctx.save();
      ctx.filter = `brightness(${document.getElementById("rngBright").value}%) contrast(${document.getElementById("rngContrast").value}%)`;
      ctx.translate(w / 2, h / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      ctx.restore();
      requestAnimationFrame(positionCropBox);
    };
    const positionCropBox = () => {
      const rect = canvas.getBoundingClientRect();
      const wrapRect = canvas.parentElement.getBoundingClientRect();
      const cw = (cropW / 100) * rect.width, ch = (cropH / 100) * rect.height;
      cropBox.style.width = cw + "px";
      cropBox.style.height = ch + "px";
      cropBox.style.left = (rect.left - wrapRect.left + (rect.width - cw) / 2) + "px";
      cropBox.style.top = (rect.top - wrapRect.top + (rect.height - ch) / 2) + "px";
    };
    img.onload = draw;

    document.getElementById("rngBright").addEventListener("input", draw);
    document.getElementById("rngContrast").addEventListener("input", draw);
    document.getElementById("rngCropW").addEventListener("input", (e) => { cropW = +e.target.value; positionCropBox(); });
    document.getElementById("rngCropH").addEventListener("input", (e) => { cropH = +e.target.value; positionCropBox(); });
    document.getElementById("rotateBtn").addEventListener("click", () => { rotation = (rotation + 90) % 360; draw(); });
    window.addEventListener("resize", positionCropBox);

    document.getElementById("savePhotoBtn").addEventListener("click", async () => {
      const cw = Math.round((cropW / 100) * canvas.width);
      const ch = Math.round((cropH / 100) * canvas.height);
      const cx = Math.round((canvas.width - cw) / 2);
      const cy = Math.round((canvas.height - ch) / 2);
      const out = document.createElement("canvas");
      out.width = cw; out.height = ch;
      out.getContext("2d").drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
      const dataUrl = out.toDataURL("image/jpeg", 0.82);
      const now = new Date();
      await Repo.documents.put({
        workspace_id: this.state.activeWorkspaceId,
        year: now.getFullYear(), month: now.getMonth() + 1,
        dataUrl, name: `khata-${Engine.iso(now)}.jpg`,
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("খাতার ছবি সংরক্ষণ হয়েছে");
    });
  },

  openPhotoViewer(id) {
    const doc = this.state.documents.find((d) => d.id === id);
    if (!doc) return;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <img src="${doc.dataUrl}" style="width:100%;border-radius:12px;margin-bottom:14px;"/>
      <div style="display:flex;gap:8px;">
        <a class="btn outline block" href="${doc.dataUrl}" download="${doc.name}">📥 ডাউনলোড</a>
        <button class="btn danger block" id="delPhotoBtn">মুছুন</button>
      </div>`);
    document.getElementById("delPhotoBtn").addEventListener("click", async () => {
      await Repo.documents.remove(id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("ছবি মুছে ফেলা হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 🕌 FUNDS (madrasa/mosque/school)
  // ---------------------------------------------------------
  FUND_TYPES: { general: "জেনারেল", zakat: "যাকাত", sadaqah: "সদকা", other: "অন্যান্য" },

  renderFunds() {
    const funds = this.state.funds;
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addFundBtn">+ নতুন ফান্ড</button></div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${funds.length ? funds.map((f) => `
            <div class="ledger-row" data-open-fund="${f.id}">
              <div class="icon">🕌</div>
              <div class="meta"><div class="title">${f.name}</div><div class="subtitle">${this.FUND_TYPES[f.type] || f.type}</div></div>
              <div class="amount neutral">${Engine.format(Engine.fundBalance(f, this.state.transactions))}</div>
            </div>`).join("") : this.emptyState("🕌", "কোনো ফান্ড নেই", "যাকাত, সদকা বা জেনারেল ফান্ড তৈরি করুন")}
        </div>
      </div>`;
  },
  bind_funds() {
    const btn = document.getElementById("addFundBtn");
    if (btn) btn.addEventListener("click", () => this.openFundSheet());
    document.querySelectorAll("[data-open-fund]").forEach((el) =>
      el.addEventListener("click", () => this.openFundSheet(el.dataset.openFund))
    );
  },
  openFundSheet(editId) {
    const editing = editId ? this.state.funds.find((f) => f.id === editId) : null;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "ফান্ড সম্পাদনা" : "নতুন ফান্ড"}</h2>
      <form id="fundForm">
        <div class="field"><label>নাম</label><input required type="text" name="name" value="${editing?.name || ""}"/></div>
        <div class="field"><label>ধরন</label>
          <select name="type">${Object.entries(this.FUND_TYPES).map(([k, v]) => `<option value="${k}" ${editing?.type === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
        <button class="btn block" type="submit">সংরক্ষণ করুন</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delFundBtn">মুছুন</button>` : ""}
      </form>`);
    document.getElementById("fundForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.funds.put({ id: editing?.id, workspace_id: this.state.activeWorkspaceId, name: fd.get("name").trim(), type: fd.get("type") });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("সংরক্ষণ হয়েছে");
    });
    const del = document.getElementById("delFundBtn");
    if (del) del.addEventListener("click", async () => {
      const inUse = this.state.transactions.some((t) => t.fund_id === editing.id);
      if (inUse) { this.toast("এই ফান্ডে লেনদেন আছে"); return; }
      await Repo.funds.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
    });
  },

  // ---------------------------------------------------------
  // 🤲 DONATIONS — named or anonymous, always linked to a real transaction
  // ---------------------------------------------------------
  renderDonations() {
    const list = [...this.state.donations].sort((a, b) => b.date.localeCompare(a.date));
    const total = Engine.sum(list.map((d) => d.amount));
    return `
      ${this.backLink()}
      <div class="balance-hero" style="margin-top:0;">
        <div class="label">সর্বমোট দান (এই ওয়ার্কস্পেসে)</div>
        <div class="amount">${Engine.format(total)}</div>
      </div>
      <div class="section"><button class="btn gold block" id="addDonationBtn">+ দান যোগ করুন</button></div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${list.length ? list.map((d) => `
            <div class="ledger-row" data-open-donation="${d.id}">
              <div class="icon">🤲</div>
              <div class="meta"><div class="title">${d.anonymous ? "বেনামী দাতা" : this.escape(d.donor_name || "দাতা")}</div>
                <div class="subtitle">${this.formatDate(d.date)}${d.fund_id ? " · " + (this.state.funds.find((f) => f.id === d.fund_id)?.name || "") : ""}</div></div>
              <div class="amount in">${Engine.format(d.amount)}</div>
            </div>`).join("") : this.emptyState("🤲", "কোনো দান নেই", "প্রথম দান রেকর্ড করুন")}
        </div>
      </div>`;
  },
  bind_donations() {
    const btn = document.getElementById("addDonationBtn");
    if (btn) btn.addEventListener("click", () => this.openDonationSheet());
    document.querySelectorAll("[data-open-donation]").forEach((el) =>
      el.addEventListener("click", () => this.openDonationSheet(el.dataset.openDonation))
    );
  },
  openDonationSheet(editId) {
    const editing = editId ? this.state.donations.find((d) => d.id === editId) : null;
    const funds = this.state.funds;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "দান সম্পাদনা" : "নতুন দান"}</h2>
      <form id="donForm">
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:12px;">
          <input type="checkbox" id="anonChk" ${editing?.anonymous ? "checked" : ""}/> বেনামী দান (নাম গোপন রাখুন)
        </label>
        <div class="field" id="donorField"><label>দাতার নাম</label><input type="text" name="donor_name" value="${editing?.donor_name || ""}" ${editing?.anonymous ? "disabled" : ""}/></div>
        <div class="field"><label>পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" name="amount" value="${editing ? Engine.toTaka(editing.amount) : ""}"/></div>
        ${funds.length ? `<div class="field"><label>ফান্ড (ঐচ্ছিক)</label>
          <select name="fund_id"><option value="">— নির্বাচন করুন —</option>${funds.map((f) => `<option value="${f.id}" ${editing?.fund_id === f.id ? "selected" : ""}>${f.name}</option>`).join("")}</select></div>` : ""}
        <div class="field"><label>জমা হবে যে হিসাবে</label>
          <select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}" ${editing?.account_id === a.id ? "selected" : ""}>${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>তারিখ</label><input required type="date" name="date" value="${editing?.date || Engine.iso(new Date())}"/></div>
        <button class="btn block" type="submit">${editing ? "সংরক্ষণ করুন" : "দান যোগ করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delDonBtn">মুছুন</button>` : ""}
      </form>`);
    document.getElementById("anonChk").addEventListener("change", (e) => {
      const input = document.querySelector('#donForm input[name="donor_name"]');
      input.disabled = e.target.checked;
      if (e.target.checked) input.value = "";
    });
    document.getElementById("donForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!this.state.accounts.length) { this.toast("প্রথমে একটি হিসাব যোগ করুন"); return; }
      const fd = new FormData(e.target);
      const anonymous = document.getElementById("anonChk").checked;
      const amount = Engine.toPaisa(fd.get("amount"));
      const cat = await this.getOrCreateCategory("দান", "income", "🤲");
      let txId = editing?.transaction_id;
      const txRec = {
        id: txId, workspace_id: this.state.activeWorkspaceId, type: "income", amount,
        category_id: cat.id, account_id: fd.get("account_id"), date: fd.get("date"),
        note: anonymous ? "বেনামী দান" : `দান — ${fd.get("donor_name") || ""}`,
        fund_id: fd.get("fund_id") || undefined,
      };
      const savedTx = await Repo.transactions.put(txRec);
      await Repo.donations.put({
        id: editing?.id, workspace_id: this.state.activeWorkspaceId, transaction_id: savedTx.id,
        anonymous, donor_name: anonymous ? "" : (fd.get("donor_name") || "").trim(),
        amount, fund_id: fd.get("fund_id") || undefined, date: fd.get("date"),
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("দান সংরক্ষণ হয়েছে");
    });
    const del = document.getElementById("delDonBtn");
    if (del) del.addEventListener("click", async () => {
      if (editing.transaction_id) await Repo.transactions.remove(editing.transaction_id);
      await Repo.donations.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("দান মুছে ফেলা হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 👥 SALARIES — employee directory + monthly payment (creates linked expense)
  // ---------------------------------------------------------
  renderSalaries() {
    const employees = this.membersByRole("employee");
    const { start } = Engine.monthRange();
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addEmployeeBtn">+ কর্মচারী যোগ করুন</button></div>
      <div class="section-title">${this.monthLabel()}</div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${employees.length ? employees.map((emp) => {
            const paidRec = this.state.salaries.find((s) => s.employee_id === emp.id && s.month === start);
            return `
            <div class="ledger-row">
              <div class="icon">🧑‍💼</div>
              <div class="meta"><div class="title">${emp.name}</div><div class="subtitle">${emp.designation || "কর্মচারী"}${emp.default_salary ? " · " + Engine.format(emp.default_salary) : ""}</div></div>
              ${paidRec
                ? `<span class="chip active" style="font-size:11px;">পরিশোধিত</span>`
                : `<button class="btn sm gold" data-pay-salary="${emp.id}">বেতন দিন</button>`}
            </div>`;
          }).join("") : this.emptyState("👥", "কোনো কর্মচারী নেই", "কর্মচারী যোগ করে মাসিক বেতন ব্যবস্থাপনা করুন")}
        </div>
      </div>`;
  },
  bind_salaries() {
    const btn = document.getElementById("addEmployeeBtn");
    if (btn) btn.addEventListener("click", () => this.openMemberSheet("employee"));
    document.querySelectorAll("[data-pay-salary]").forEach((el) =>
      el.addEventListener("click", () => this.openPaySalarySheet(el.dataset.paySalary))
    );
  },
  openPaySalarySheet(employeeId) {
    const emp = this.state.members.find((m) => m.id === employeeId);
    const { start } = Engine.monthRange();
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${emp.name} — বেতন পরিশোধ</h2>
      <form id="paySalForm">
        <div class="field"><label>পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" name="amount" value="${emp.default_salary ? Engine.toTaka(emp.default_salary) : ""}"/></div>
        <div class="field"><label>যে হিসাব থেকে</label>
          <select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}">${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>তারিখ</label><input required type="date" name="date" value="${Engine.iso(new Date())}"/></div>
        <button class="btn block" type="submit">বেতন পরিশোধ করুন</button>
      </form>`);
    document.getElementById("paySalForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!this.state.accounts.length) { this.toast("প্রথমে একটি হিসাব যোগ করুন"); return; }
      const fd = new FormData(e.target);
      const cat = await this.getOrCreateCategory("বেতন", "expense", "👥");
      const amount = Engine.toPaisa(fd.get("amount"));
      const tx = await Repo.transactions.put({
        workspace_id: this.state.activeWorkspaceId, type: "expense", amount,
        category_id: cat.id, account_id: fd.get("account_id"), date: fd.get("date"),
        note: `বেতন — ${emp.name}`,
      });
      await Repo.salaries.put({
        workspace_id: this.state.activeWorkspaceId, employee_id: employeeId,
        month: start, amount, paid_date: fd.get("date"), transaction_id: tx.id,
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("বেতন পরিশোধ সংরক্ষণ হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // ✅ EXPENSE APPROVALS
  // ---------------------------------------------------------
  renderApprovals() {
    const pending = this.state.transactions.filter((t) => t.status === "pending");
    return `
      ${this.backLink()}
      <div class="section">
        ${pending.length ? `<div class="ledger">${pending.map((t) => {
          const cat = this.categoryById(t.category_id);
          return `
          <div class="ledger-row">
            <div class="icon">${cat?.icon || "🧾"}</div>
            <div class="meta"><div class="title">${cat?.name || ""}</div><div class="subtitle">${this.formatDate(t.date)}${t.note ? " · " + this.escape(t.note) : ""}</div></div>
            <div class="amount out" style="margin-right:8px;">${Engine.format(t.amount)}</div>
            <div style="display:flex;gap:6px;">
              <button class="btn sm" data-approve="${t.id}">✅</button>
              <button class="btn sm danger" data-reject="${t.id}">✕</button>
            </div>
          </div>`;
        }).join("")}</div>` : this.emptyState("✅", "অনুমোদনের অপেক্ষায় কিছু নেই", "সব খরচ অনুমোদিত")}
      </div>`;
  },
  bind_approvals() {
    document.querySelectorAll("[data-approve]").forEach((el) =>
      el.addEventListener("click", async () => {
        const t = this.state.transactions.find((x) => x.id === el.dataset.approve);
        t.status = "approved";
        await Repo.transactions.put(t);
        await Repo.audit_logs.put({ workspace_id: this.state.activeWorkspaceId, action: "approve_expense", ref_id: t.id, at: Date.now() });
        await this.enterActiveWorkspace(); this.render();
        this.toast("অনুমোদিত হয়েছে");
      })
    );
    document.querySelectorAll("[data-reject]").forEach((el) =>
      el.addEventListener("click", async () => {
        const id = el.dataset.reject;
        await Repo.audit_logs.put({ workspace_id: this.state.activeWorkspaceId, action: "reject_expense", ref_id: id, at: Date.now() });
        await Repo.transactions.remove(id);
        await this.enterActiveWorkspace(); this.render();
        this.toast("বাতিল করা হয়েছে");
      })
    );
  },

  // ---------------------------------------------------------
  // 📦 INVENTORY (shop)
  // ---------------------------------------------------------
  renderInventory() {
    const items = this.state.inventory;
    const value = Engine.inventoryValue(items);
    const lowStock = items.filter((i) => (i.low_stock_alert || 0) > 0 && (i.stock_qty || 0) <= i.low_stock_alert);
    return `
      ${this.backLink()}
      <div class="balance-hero" style="margin-top:0;">
        <div class="label">মোট স্টক মূল্য (ক্রয়মূল্যে)</div>
        <div class="amount">${Engine.format(value)}</div>
      </div>
      ${lowStock.length ? `
      <div class="section-title" style="color:var(--terracotta);">⚠️ কম মজুদ — ${lowStock.length}টি পণ্য</div>
      <div class="section" style="padding-top:0;">
        <div class="ledger" style="border-color:var(--terracotta);">
          ${lowStock.map((i) => `
            <div class="ledger-row" data-open-item="${i.id}">
              <div class="icon">⚠️</div>
              <div class="meta"><div class="title">${i.name}</div><div class="subtitle">বর্তমান মজুদ: ${i.stock_qty || 0} ${i.unit || "পিস"} · সর্বনিম্ন: ${i.low_stock_alert} ${i.unit || "পিস"}</div></div>
            </div>`).join("")}
        </div>
      </div>` : ""}
      <div class="section"><button class="btn gold block" id="addItemBtn">+ নতুন পণ্য</button></div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${items.length ? items.map((i) => `
            <div class="ledger-row" data-open-item="${i.id}">
              <div class="icon">📦</div>
              <div class="meta"><div class="title">${i.name}</div><div class="subtitle">মজুদ: ${i.stock_qty || 0} ${i.unit || "পিস"} · বিক্রয়মূল্য ${Engine.format(i.sale_price || 0)}</div></div>
              <div class="amount neutral">${(i.low_stock_alert || 0) > 0 && (i.stock_qty || 0) <= i.low_stock_alert ? "⚠️" : ""}</div>
            </div>`).join("") : this.emptyState("📦", "কোনো পণ্য নেই", "পণ্য যোগ করে স্টক ব্যবস্থাপনা শুরু করুন")}
        </div>
      </div>`;
  },
  bind_inventory() {
    const btn = document.getElementById("addItemBtn");
    if (btn) btn.addEventListener("click", () => this.openItemSheet());
    document.querySelectorAll("[data-open-item]").forEach((el) =>
      el.addEventListener("click", () => this.openItemSheet(el.dataset.openItem))
    );
  },
  openItemSheet(editId) {
    const editing = editId ? this.state.inventory.find((i) => i.id === editId) : null;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "পণ্য সম্পাদনা" : "নতুন পণ্য"}</h2>
      <form id="itemForm">
        <div class="field"><label>নাম</label><input required type="text" name="name" value="${editing?.name || ""}"/></div>
        <div class="field"><label>একক (পিস/কেজি/লিটার)</label><input type="text" name="unit" value="${editing?.unit || "পিস"}"/></div>
        <div class="field"><label>ক্রয়মূল্য (৳)</label><input required type="number" step="0.01" min="0" name="cost_price" value="${editing ? Engine.toTaka(editing.cost_price) : ""}"/></div>
        <div class="field"><label>বিক্রয়মূল্য (৳)</label><input required type="number" step="0.01" min="0" name="sale_price" value="${editing ? Engine.toTaka(editing.sale_price) : ""}"/></div>
        <div class="field"><label>বর্তমান মজুদ</label><input required type="number" step="1" min="0" name="stock_qty" value="${editing?.stock_qty ?? 0}"/></div>
        <div class="field"><label>স্বল্প মজুদ সতর্কতা (ঐচ্ছিক)</label><input type="number" step="1" min="0" name="low_stock_alert" value="${editing?.low_stock_alert || ""}"/></div>
        <button class="btn block" type="submit">সংরক্ষণ করুন</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delItemBtn">মুছুন</button>` : ""}
      </form>`);
    document.getElementById("itemForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.inventory.put({
        id: editing?.id, workspace_id: this.state.activeWorkspaceId,
        name: fd.get("name").trim(), unit: fd.get("unit").trim() || "পিস",
        cost_price: Engine.toPaisa(fd.get("cost_price")), sale_price: Engine.toPaisa(fd.get("sale_price")),
        stock_qty: +fd.get("stock_qty"), low_stock_alert: fd.get("low_stock_alert") ? +fd.get("low_stock_alert") : 0,
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("সংরক্ষণ হয়েছে");
    });
    const del = document.getElementById("delItemBtn");
    if (del) del.addEventListener("click", async () => {
      const inUse = this.state.sales.some((s) => s.item_id === editing.id) || this.state.purchases.some((p) => p.item_id === editing.id);
      if (inUse) { this.toast("এই পণ্যে লেনদেন আছে"); return; }
      await Repo.inventory.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
    });
  },

  // ---------------------------------------------------------
  // 🧾 SALES (shop) — decrements stock, records cash received now
  // ---------------------------------------------------------
  renderSales() {
    const list = [...this.state.sales].sort((a, b) => b.date.localeCompare(a.date));
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addSaleBtn">+ বিক্রয় রেকর্ড করুন</button></div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${list.length ? list.map((s) => {
            const item = this.state.inventory.find((i) => i.id === s.item_id);
            const member = this.state.members.find((m) => m.id === s.member_id);
            const due = s.total - s.paid;
            return `
            <div class="ledger-row">
              <div class="icon">🧾</div>
              <div class="meta"><div class="title">${item?.name || "পণ্য"} × ${s.qty}</div>
                <div class="subtitle">${this.formatDate(s.date)}${member ? " · " + member.name : ""}${due > 0 ? " · বাকি " + Engine.format(due) : ""}</div></div>
              <div class="amount in">${Engine.format(s.total)}</div>
            </div>`;
          }).join("") : this.emptyState("🧾", "কোনো বিক্রয় নেই", "প্রথম বিক্রয় রেকর্ড করুন")}
        </div>
      </div>`;
  },
  bind_sales() {
    const btn = document.getElementById("addSaleBtn");
    if (btn) btn.addEventListener("click", () => this.openSaleSheet());
  },
  openSaleSheet() {
    if (!this.state.inventory.length) { this.toast("প্রথমে একটি পণ্য যোগ করুন"); return; }
    if (!this.state.accounts.length) { this.toast("প্রথমে একটি হিসাব যোগ করুন"); return; }
    const customers = this.membersByRole("customer");
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>নতুন বিক্রয়</h2>
      <form id="saleForm">
        <div class="field"><label>পণ্য</label>
          <select name="item_id" id="saleItemSelect">${this.state.inventory.map((i) => `<option value="${i.id}" data-price="${i.sale_price}">${i.name} (মজুদ: ${i.stock_qty})</option>`).join("")}</select></div>
        <div class="field"><label>পরিমাণ</label><input required type="number" min="1" step="1" name="qty" value="1"/></div>
        <div class="field"><label>একক মূল্য (৳)</label><input required type="number" step="0.01" min="0" name="unit_price" id="saleUnitPrice"/></div>
        <div class="field"><label>ক্রেতা (ঐচ্ছিক)</label>
          <select name="member_id"><option value="">সাধারণ ক্রেতা</option>${customers.map((c) => `<option value="${c.id}">${c.name}</option>`).join("")}</select></div>
        <div class="field"><label>পরিশোধিত পরিমাণ (৳)</label><input required type="number" step="0.01" min="0" name="paid" id="salePaid"/></div>
        <div class="field"><label>যে হিসাবে জমা</label><select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}">${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>তারিখ</label><input required type="date" name="date" value="${Engine.iso(new Date())}"/></div>
        <button class="btn block" type="submit">বিক্রয় সংরক্ষণ করুন</button>
      </form>`);
    const itemSelect = document.getElementById("saleItemSelect");
    const priceInput = document.getElementById("saleUnitPrice");
    const paidInput = document.getElementById("salePaid");
    const syncPrice = () => {
      priceInput.value = Engine.toTaka(+itemSelect.selectedOptions[0].dataset.price);
      paidInput.value = priceInput.value;
    };
    syncPrice();
    itemSelect.addEventListener("change", syncPrice);
    document.getElementById("saleForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const item = this.state.inventory.find((i) => i.id === fd.get("item_id"));
      const qty = +fd.get("qty");
      const unitPrice = Engine.toPaisa(fd.get("unit_price"));
      const total = Engine.lineTotal(qty, unitPrice);
      const costTotal = Engine.lineTotal(qty, item.cost_price);
      const paid = Math.min(total, Engine.toPaisa(fd.get("paid")));
      let txId;
      if (paid > 0) {
        const cat = await this.getOrCreateCategory("বিক্রয়", "income", "🧾");
        const tx = await Repo.transactions.put({
          workspace_id: this.state.activeWorkspaceId, type: "income", amount: paid,
          category_id: cat.id, account_id: fd.get("account_id"), date: fd.get("date"), note: `বিক্রয় — ${item.name}`,
        });
        txId = tx.id;
      }
      await Repo.sales.put({
        workspace_id: this.state.activeWorkspaceId, item_id: item.id, member_id: fd.get("member_id") || undefined,
        qty, unit_price: unitPrice, total, cost_total: costTotal, paid, date: fd.get("date"), transaction_id: txId,
      });
      item.stock_qty = (item.stock_qty || 0) - qty;
      await Repo.inventory.put(item);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("বিক্রয় সংরক্ষণ হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 🛒 PURCHASES (shop) — increments stock, records cash paid now
  // ---------------------------------------------------------
  renderPurchases() {
    const list = [...this.state.purchases].sort((a, b) => b.date.localeCompare(a.date));
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addPurchaseBtn">+ ক্রয় রেকর্ড করুন</button></div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${list.length ? list.map((p) => {
            const item = this.state.inventory.find((i) => i.id === p.item_id);
            const member = this.state.members.find((m) => m.id === p.member_id);
            const due = p.total - p.paid;
            return `
            <div class="ledger-row">
              <div class="icon">🛒</div>
              <div class="meta"><div class="title">${item?.name || "পণ্য"} × ${p.qty}</div>
                <div class="subtitle">${this.formatDate(p.date)}${member ? " · " + member.name : ""}${due > 0 ? " · বাকি " + Engine.format(due) : ""}</div></div>
              <div class="amount out">${Engine.format(p.total)}</div>
            </div>`;
          }).join("") : this.emptyState("🛒", "কোনো ক্রয় নেই", "সরবরাহকারীর কাছ থেকে ক্রয় রেকর্ড করুন")}
        </div>
      </div>`;
  },
  bind_purchases() {
    const btn = document.getElementById("addPurchaseBtn");
    if (btn) btn.addEventListener("click", () => this.openPurchaseSheet());
  },
  openPurchaseSheet() {
    if (!this.state.inventory.length) { this.toast("প্রথমে একটি পণ্য যোগ করুন"); return; }
    if (!this.state.accounts.length) { this.toast("প্রথমে একটি হিসাব যোগ করুন"); return; }
    const suppliers = this.membersByRole("supplier");
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>নতুন ক্রয়</h2>
      <form id="purForm">
        <div class="field"><label>পণ্য</label>
          <select name="item_id" id="purItemSelect">${this.state.inventory.map((i) => `<option value="${i.id}" data-price="${i.cost_price}">${i.name}</option>`).join("")}</select></div>
        <div class="field"><label>পরিমাণ</label><input required type="number" min="1" step="1" name="qty" value="1"/></div>
        <div class="field"><label>একক মূল্য (৳)</label><input required type="number" step="0.01" min="0" name="unit_price" id="purUnitPrice"/></div>
        <div class="field"><label>সরবরাহকারী (ঐচ্ছিক)</label>
          <select name="member_id"><option value="">—</option>${suppliers.map((s) => `<option value="${s.id}">${s.name}</option>`).join("")}</select></div>
        <div class="field"><label>পরিশোধিত পরিমাণ (৳)</label><input required type="number" step="0.01" min="0" name="paid" id="purPaid"/></div>
        <div class="field"><label>যে হিসাব থেকে</label><select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}">${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>তারিখ</label><input required type="date" name="date" value="${Engine.iso(new Date())}"/></div>
        <button class="btn block" type="submit">ক্রয় সংরক্ষণ করুন</button>
      </form>`);
    const itemSelect = document.getElementById("purItemSelect");
    const priceInput = document.getElementById("purUnitPrice");
    const paidInput = document.getElementById("purPaid");
    const syncPrice = () => { priceInput.value = Engine.toTaka(+itemSelect.selectedOptions[0].dataset.price); paidInput.value = priceInput.value; };
    syncPrice();
    itemSelect.addEventListener("change", syncPrice);
    document.getElementById("purForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const item = this.state.inventory.find((i) => i.id === fd.get("item_id"));
      const qty = +fd.get("qty");
      const unitPrice = Engine.toPaisa(fd.get("unit_price"));
      const total = Engine.lineTotal(qty, unitPrice);
      const paid = Math.min(total, Engine.toPaisa(fd.get("paid")));
      let txId;
      if (paid > 0) {
        const cat = await this.getOrCreateCategory("ক্রয়", "expense", "🛒");
        const tx = await Repo.transactions.put({
          workspace_id: this.state.activeWorkspaceId, type: "expense", amount: paid,
          category_id: cat.id, account_id: fd.get("account_id"), date: fd.get("date"), note: `ক্রয় — ${item.name}`,
        });
        txId = tx.id;
      }
      await Repo.purchases.put({
        workspace_id: this.state.activeWorkspaceId, item_id: item.id, member_id: fd.get("member_id") || undefined,
        qty, unit_price: unitPrice, total, paid, date: fd.get("date"), transaction_id: txId,
      });
      item.stock_qty = (item.stock_qty || 0) + qty;
      await Repo.inventory.put(item);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("ক্রয় সংরক্ষণ হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 📒 CUSTOMER / SUPPLIER LEDGER
  // ---------------------------------------------------------
  renderLedger() {
    const parties = [...this.membersByRole("customer"), ...this.membersByRole("supplier")];
    return `
      ${this.backLink()}
      <div class="section" style="display:flex;gap:8px;">
        <button class="btn gold block" id="addCustomerBtn">+ ক্রেতা</button>
        <button class="btn outline block" id="addSupplierBtn">+ সরবরাহকারী</button>
      </div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${parties.length ? parties.map((m) => {
            const due = Engine.memberDue(m.id, this.state.sales, this.state.purchases);
            return `
            <div class="ledger-row" data-open-payment="${m.id}">
              <div class="icon">${m.role === "customer" ? "🧑" : "🚚"}</div>
              <div class="meta"><div class="title">${m.name}</div><div class="subtitle">${m.role === "customer" ? "ক্রেতা" : "সরবরাহকারী"}</div></div>
              <div class="amount ${due > 0 ? "in" : due < 0 ? "out" : "neutral"}">${due === 0 ? "পরিশোধিত" : Engine.format(Math.abs(due))}</div>
            </div>`;
          }).join("") : this.emptyState("📒", "কোনো ক্রেতা/সরবরাহকারী নেই", "উপরের বাটনে যোগ করুন")}
        </div>
      </div>`;
  },
  bind_ledger() {
    const c = document.getElementById("addCustomerBtn");
    if (c) c.addEventListener("click", () => this.openMemberSheet("customer"));
    const s = document.getElementById("addSupplierBtn");
    if (s) s.addEventListener("click", () => this.openMemberSheet("supplier"));
    document.querySelectorAll("[data-open-payment]").forEach((el) =>
      el.addEventListener("click", () => this.openPaymentSheet(el.dataset.openPayment))
    );
  },
  openPaymentSheet(memberId) {
    const m = this.state.members.find((x) => x.id === memberId);
    const due = Engine.memberDue(memberId, this.state.sales, this.state.purchases);
    if (due === 0) { this.toast("কোনো বকেয়া নেই"); return; }
    const isCustomer = m.role === "customer";
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${m.name} — ${isCustomer ? "পাওনা আদায়" : "দেনা পরিশোধ"}</h2>
      <p style="font-size:13px;color:var(--text-dim);margin-bottom:14px;">বর্তমান ${isCustomer ? "পাওনা" : "দেনা"}: ${Engine.format(Math.abs(due))}</p>
      <form id="paymentForm">
        <div class="field"><label>পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" name="amount" value="${Engine.toTaka(Math.abs(due))}"/></div>
        <div class="field"><label>${isCustomer ? "যে হিসাবে জমা" : "যে হিসাব থেকে"}</label>
          <select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}">${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>তারিখ</label><input required type="date" name="date" value="${Engine.iso(new Date())}"/></div>
        <button class="btn block" type="submit">সংরক্ষণ করুন</button>
      </form>`);
    document.getElementById("paymentForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      let amount = Math.min(Math.abs(due), Engine.toPaisa(fd.get("amount")));
      const list = isCustomer ? this.state.sales : this.state.purchases;
      const openInvoices = list.filter((r) => r.member_id === memberId && r.total > r.paid).sort((a, b) => a.date.localeCompare(b.date));
      for (const inv of openInvoices) {
        if (amount <= 0) break;
        const invDue = inv.total - inv.paid;
        const apply = Math.min(invDue, amount);
        inv.paid += apply;
        amount -= apply;
        await (isCustomer ? Repo.sales : Repo.purchases).put(inv);
      }
      const cat = await this.getOrCreateCategory(isCustomer ? "পাওনা আদায়" : "দেনা পরিশোধ", isCustomer ? "income" : "expense", "📒");
      await Repo.transactions.put({
        workspace_id: this.state.activeWorkspaceId, type: isCustomer ? "income" : "expense",
        amount: Engine.toPaisa(fd.get("amount")), category_id: cat.id, account_id: fd.get("account_id"),
        date: fd.get("date"), note: `${m.name} — পেমেন্ট`,
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("পেমেন্ট সংরক্ষণ হয়েছে");
    });
  },

  // ---- shared member (employee/customer/supplier) sheet ----
  openMemberSheet(role) {
    const label = { employee: "কর্মচারী", customer: "ক্রেতা", supplier: "সরবরাহকারী" }[role];
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>নতুন ${label}</h2>
      <form id="memberForm">
        <div class="field"><label>নাম</label><input required type="text" name="name"/></div>
        ${role === "employee" ? `
        <div class="field"><label>পদবি (ঐচ্ছিক)</label><input type="text" name="designation"/></div>
        <div class="field"><label>মাসিক বেতন (ঐচ্ছিক, ৳)</label><input type="number" step="0.01" min="0" name="default_salary"/></div>` : ""}
        <div class="field"><label>ফোন (ঐচ্ছিক)</label><input type="text" name="phone"/></div>
        <button class="btn block" type="submit">যোগ করুন</button>
      </form>`);
    document.getElementById("memberForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.members.put({
        workspace_id: this.state.activeWorkspaceId, role, name: fd.get("name").trim(),
        designation: fd.get("designation")?.trim() || "", phone: fd.get("phone")?.trim() || "",
        default_salary: fd.get("default_salary") ? Engine.toPaisa(fd.get("default_salary")) : 0,
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast(`${label} যোগ হয়েছে`);
    });
  },

  // ---------------------------------------------------------
  // 🧑‍🎓 HOSTEL RESIDENTS — room/seat, guardian contact, monthly fee, active/left status
  // ---------------------------------------------------------
  renderResidents() {
    const residents = this.membersByRole("resident");
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addResidentBtn">+ ছাত্র/ছাত্রী যোগ করুন</button></div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${residents.length ? residents.map((r) => `
            <div class="ledger-row" data-open-resident="${r.id}">
              <div class="icon">🧑‍🎓</div>
              <div class="meta"><div class="title">${this.escape(r.name)}</div>
                <div class="subtitle">${r.room_no ? "রুম " + this.escape(r.room_no) : ""}${r.seat_no ? " · সিট " + this.escape(r.seat_no) : ""}${r.phone ? " · " + this.escape(r.phone) : ""}</div></div>
              <span class="chip ${r.status === "left" ? "" : "active"}" style="font-size:10.5px;padding:3px 10px;">${r.status === "left" ? "চলে গেছে" : "বর্তমান"}</span>
            </div>`).join("") : this.emptyState("🧑‍🎓", "কোনো ছাত্র/ছাত্রী নেই", "হোস্টেলে থাকা ছাত্র/ছাত্রী যোগ করুন")}
        </div>
      </div>`;
  },
  bind_residents() {
    const btn = document.getElementById("addResidentBtn");
    if (btn) btn.addEventListener("click", () => this.openResidentSheet());
    document.querySelectorAll("[data-open-resident]").forEach((el) =>
      el.addEventListener("click", () => this.openResidentSheet(el.dataset.openResident))
    );
  },
  openResidentSheet(editId) {
    const editing = editId ? this.state.members.find((m) => m.id === editId) : null;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "তথ্য সম্পাদনা" : "নতুন ছাত্র/ছাত্রী"}</h2>
      <form id="residentForm">
        <div class="field"><label>নাম</label><input required type="text" name="name" value="${editing ? this.escape(editing.name) : ""}"/></div>
        <div class="field"><label>ফোন (ঐচ্ছিক)</label><input type="text" name="phone" value="${editing ? this.escape(editing.phone || "") : ""}"/></div>
        <div class="field"><label>অভিভাবকের ফোন (ঐচ্ছিক)</label><input type="text" name="guardian_phone" value="${editing ? this.escape(editing.guardian_phone || "") : ""}"/></div>
        <div class="field"><label>রুম নম্বর (ঐচ্ছিক)</label><input type="text" name="room_no" value="${editing ? this.escape(editing.room_no || "") : ""}"/></div>
        <div class="field"><label>সিট নম্বর (ঐচ্ছিক)</label><input type="text" name="seat_no" value="${editing ? this.escape(editing.seat_no || "") : ""}"/></div>
        <div class="field"><label>মাসিক সিট ভাড়া (ঐচ্ছিক, ৳)</label><input type="number" step="0.01" min="0" name="monthly_fee" value="${editing?.monthly_fee ? Engine.toTaka(editing.monthly_fee) : ""}"/></div>
        <div class="field"><label>ঠিকানা (ঐচ্ছিক)</label><input type="text" name="address" value="${editing ? this.escape(editing.address || "") : ""}"/></div>
        ${editing ? `<div class="field"><label>অবস্থা</label>
          <select name="status"><option value="active" ${(editing.status || "active") === "active" ? "selected" : ""}>বর্তমানে আছে</option><option value="left" ${editing.status === "left" ? "selected" : ""}>চলে গেছে</option></select></div>` : ""}
        <button class="btn gold block" type="submit">${editing ? "সংরক্ষণ করুন" : "যোগ করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delResidentBtn">মুছুন</button>` : ""}
      </form>`);
    document.getElementById("residentForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.members.put({
        id: editing?.id, workspace_id: this.state.activeWorkspaceId, role: "resident",
        name: fd.get("name").trim(), phone: fd.get("phone").trim(), guardian_phone: fd.get("guardian_phone").trim(),
        room_no: fd.get("room_no").trim(), seat_no: fd.get("seat_no").trim(),
        monthly_fee: fd.get("monthly_fee") ? Engine.toPaisa(fd.get("monthly_fee")) : 0,
        address: fd.get("address").trim(), status: editing ? fd.get("status") : "active",
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast(editing ? "সংরক্ষণ হয়েছে" : "যোগ করা হয়েছে");
    });
    const del = document.getElementById("delResidentBtn");
    if (del) del.addEventListener("click", async () => {
      const inUse = this.state.hostelFees.some((f) => f.resident_id === editing.id);
      if (inUse) { this.toast("এই ছাত্র/ছাত্রীর ফি রেকর্ড আছে, মুছে ফেলা যাবে না — বদলে \"চলে গেছে\" করুন"); return; }
      await Repo.members.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("মুছে ফেলা হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 🛏️ HOSTEL FEE COLLECTION — monthly seat/food fee, same linked-transaction pattern as salaries
  // ---------------------------------------------------------
  renderHostelFees() {
    const residents = this.membersByRole("resident").filter((r) => (r.status || "active") === "active");
    const { start } = Engine.monthRange();
    return `
      ${this.backLink()}
      <div class="section-title" style="margin-top:0;">${this.monthLabel()}</div>
      <div class="section" style="padding-top:0;">
        <div class="ledger">
          ${residents.length ? residents.map((r) => {
            const paidRec = this.state.hostelFees.find((f) => f.resident_id === r.id && f.month === start);
            return `
            <div class="ledger-row">
              <div class="icon">🛏️</div>
              <div class="meta"><div class="title">${this.escape(r.name)}</div>
                <div class="subtitle">${r.room_no ? "রুম " + this.escape(r.room_no) : ""}${r.monthly_fee ? " · " + Engine.format(r.monthly_fee) : ""}</div></div>
              ${paidRec
                ? `<span class="chip active" style="font-size:11px;">আদায় হয়েছে</span>`
                : `<button class="btn sm gold" data-collect-fee="${r.id}">আদায় করুন</button>`}
            </div>`;
          }).join("") : this.emptyState("🛏️", "কোনো বর্তমান ছাত্র/ছাত্রী নেই", "প্রথমে ছাত্র/ছাত্রী যোগ করুন")}
        </div>
      </div>`;
  },
  bind_hostelfees() {
    document.querySelectorAll("[data-collect-fee]").forEach((el) =>
      el.addEventListener("click", () => this.openCollectHostelFeeSheet(el.dataset.collectFee))
    );
  },
  openCollectHostelFeeSheet(residentId) {
    const resident = this.state.members.find((m) => m.id === residentId);
    const { start } = Engine.monthRange();
    if (!this.state.accounts.length) { this.toast("প্রথমে একটি হিসাব যোগ করুন"); return; }
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${this.escape(resident.name)} — সিট ভাড়া আদায়</h2>
      <form id="collectFeeForm">
        <div class="field"><label>পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" name="amount" value="${resident.monthly_fee ? Engine.toTaka(resident.monthly_fee) : ""}"/></div>
        <div class="field"><label>যে হিসাবে জমা</label>
          <select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}">${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>তারিখ</label><input required type="date" name="date" value="${Engine.iso(new Date())}"/></div>
        <button class="btn gold block" type="submit">আদায় সংরক্ষণ করুন</button>
      </form>`);
    document.getElementById("collectFeeForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const cat = await this.getOrCreateCategory("সিট ভাড়া", "income", "🛏️");
      const amount = Engine.toPaisa(fd.get("amount"));
      const tx = await Repo.transactions.put({
        workspace_id: this.state.activeWorkspaceId, type: "income", amount,
        category_id: cat.id, account_id: fd.get("account_id"), date: fd.get("date"),
        note: `সিট ভাড়া — ${resident.name}`,
      });
      await Repo.hostel_fees.put({
        workspace_id: this.state.activeWorkspaceId, resident_id: residentId,
        month: start, amount, paid_date: fd.get("date"), transaction_id: tx.id,
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("আদায় সংরক্ষণ হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 📊 REPORTS & CHARTS (canvas, fully offline, printable)
  // ---------------------------------------------------------
  renderReports() {
    return `
      ${this.backLink()}
      <div class="section" style="display:flex;gap:8px;">
        <button class="btn outline block" id="printReportBtn">🖨️ প্রিন্ট করুন</button>
        <button class="btn outline block" id="copyReportBtn">📋 কপি করুন</button>
        <button class="btn outline block" id="shareReportBtn">📤 শেয়ার করুন</button>
      </div>
      <div class="section-title">এই মাসের খরচ বিভাগ অনুযায়ী</div>
      <div class="section" style="padding-top:0;">
        <div class="report-canvas-wrap"><canvas id="pieCanvas" width="300" height="220" style="width:100%;height:auto;"></canvas>
        <div class="legend" id="pieLegend"></div></div>
      </div>
      <div class="section-title">গত ৬ মাসের আয়-ব্যয়</div>
      <div class="section" style="padding-top:0;">
        <div class="report-canvas-wrap"><canvas id="barCanvas" width="300" height="220" style="width:100%;height:auto;"></canvas>
        <div class="legend"><span class="li"><span class="sw" style="background:var(--emerald)"></span>আয়</span><span class="li"><span class="sw" style="background:var(--terracotta)"></span>খরচ</span></div></div>
      </div>`;
  },
  reportSummaryText() {
    const { start, end } = Engine.monthRange();
    const { income, expense } = Engine.periodTotals(this.state.transactions, start, end);
    const breakdown = Engine.categoryBreakdown(this.state.transactions, start, end, "expense");
    const lines = [
      `হিসাবঘর — ${this.activeWorkspace?.name || ""} — মাসিক সারাংশ`,
      `মাস: ${this.formatDate(start).split(" ").slice(1).join(" ")}`,
      `মোট আয়: ${Engine.format(income)}`,
      `মোট খরচ: ${Engine.format(expense)}`,
      `সঞ্চয়: ${Engine.format(income - expense)}`,
      "",
      "বিভাগ অনুযায়ী খরচ:",
      ...breakdown.map((b) => `- ${this.categoryById(b.category_id)?.name || "?"}: ${Engine.format(b.amount)}`),
    ];
    return lines.join("\n");
  },
  bind_reports() {
    const printBtn = document.getElementById("printReportBtn");
    if (printBtn) printBtn.addEventListener("click", () => window.print());
    const copyBtn = document.getElementById("copyReportBtn");
    if (copyBtn) copyBtn.addEventListener("click", async () => {
      const text = this.reportSummaryText();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          this.toast("রিপোর্ট কপি হয়েছে");
        } catch (err) {
          this.toast("কপি করা যায়নি — ব্রাউজার অনুমতি দেয়নি");
        }
      } else {
        this.toast("এই ব্রাউজারে কপি সমর্থিত নয়");
      }
    });
    const shareBtn = document.getElementById("shareReportBtn");
    if (shareBtn) shareBtn.addEventListener("click", async () => {
      const text = this.reportSummaryText();
      if (navigator.share) {
        try {
          await navigator.share({ title: "হিসাবঘর রিপোর্ট", text });
        } catch (err) {
          if (err.name !== "AbortError") this.toast("শেয়ার করা যায়নি");
        }
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          this.toast("এই ব্রাউজারে শেয়ার সমর্থিত নয় — রিপোর্ট কপি করা হয়েছে");
        } catch (err) {
          this.toast("এই ব্রাউজারে শেয়ার সমর্থিত নয়");
        }
      } else {
        this.toast("এই ব্রাউজারে শেয়ার সমর্থিত নয়");
      }
    });
    this.drawPieChart();
    this.drawBarChart();
  },
  PALETTE: ["#1F6F5C", "#C79A46", "#B4483A", "#5B655E", "#2E8C74", "#9c7830", "#7d3128", "#8AA69E"],
  drawPieChart() {
    const canvas = document.getElementById("pieCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const { start, end } = Engine.monthRange();
    const data = Engine.categoryBreakdown(this.state.transactions, start, end, "expense");
    const total = Engine.sum(data.map((d) => d.amount));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const cx = 110, cy = 110, r = 90;
    if (!total) {
      ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--text-dim");
      ctx.font = "13px sans-serif"; ctx.fillText("এই মাসে কোনো খরচ নেই", 20, 115);
      return;
    }
    let start_angle = -Math.PI / 2;
    const legend = document.getElementById("pieLegend");
    let legendHTML = "";
    data.slice(0, 8).forEach((d, i) => {
      const slice = (d.amount / total) * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, start_angle, start_angle + slice);
      ctx.closePath();
      ctx.fillStyle = this.PALETTE[i % this.PALETTE.length];
      ctx.fill();
      start_angle += slice;
      const cat = this.categoryById(d.category_id);
      legendHTML += `<span class="li"><span class="sw" style="background:${this.PALETTE[i % this.PALETTE.length]}"></span>${cat?.name || "?"} · ${Math.round((d.amount / total) * 100)}%</span>`;
    });
    if (legend) legend.innerHTML = legendHTML;
  },
  drawBarChart() {
    const canvas = document.getElementById("barCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push(d);
    }
    const totals = months.map((d) => {
      const { start, end } = Engine.monthRange(d);
      return Engine.periodTotals(this.state.transactions, start, end);
    });
    const max = Math.max(1, ...totals.map((t) => Math.max(t.income, t.expense)));
    const chartW = canvas.width - 20, chartH = canvas.height - 40;
    const groupW = chartW / months.length;
    totals.forEach((t, i) => {
      const x = 10 + i * groupW;
      const hIncome = (t.income / max) * chartH;
      const hExpense = (t.expense / max) * chartH;
      ctx.fillStyle = "#1F6F5C";
      ctx.fillRect(x + 4, chartH - hIncome + 10, groupW / 2 - 8, hIncome);
      ctx.fillStyle = "#B4483A";
      ctx.fillRect(x + groupW / 2 + 2, chartH - hExpense + 10, groupW / 2 - 8, hExpense);
      ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--text-dim");
      ctx.font = "9px sans-serif"; ctx.textAlign = "center";
      ctx.fillText(months[i].toLocaleDateString("bn-BD", { month: "short" }), x + groupW / 2, canvas.height - 6);
    });
  },

  // ---------------------------------------------------------
  // 📝 NOTES (#44) — workspace-scoped, optional transaction link, searchable
  // ---------------------------------------------------------
  renderNotes() {
    const q = (this.state.noteSearch || "").trim().toLowerCase();
    let notes = [...this.state.notes].sort((a, b) => b.created_at - a.created_at);
    if (q) notes = notes.filter((n) => (n.title + " " + n.body).toLowerCase().includes(q));
    return `
      ${this.backLink()}
      <div class="section" style="display:flex;gap:8px;">
        <input type="text" id="noteSearchInput" value="${this.escape(this.state.noteSearch || "")}" placeholder="🔍 নোট খুঁজুন..."
          style="flex:1;padding:11px 13px;border:1px solid var(--line);border-radius:11px;background:var(--bg-elev);"/>
        <button class="btn gold sm" id="addNoteBtn">+ নোট</button>
      </div>
      <div class="section" style="padding-top:0;">
        ${notes.length ? `<div class="ledger">${notes.map((n) => `
          <div class="ledger-row" data-open-note="${n.id}">
            <div class="icon">📝</div>
            <div class="meta"><div class="title">${this.escape(n.title || "শিরোনামহীন")}</div>
              <div class="subtitle">${new Date(n.created_at).toLocaleDateString("bn-BD")}${n.transaction_id ? " · লেনদেনের সাথে যুক্ত" : ""} · ${this.escape((n.body || "").slice(0, 40))}</div></div>
          </div>`).join("")}</div>`
          : this.emptyState("📝", q ? "কোনো নোট পাওয়া যায়নি" : "কোনো নোট নেই", q ? "" : "প্রথম নোট যোগ করুন")}
      </div>`;
  },
  bind_notes() {
    const searchInput = document.getElementById("noteSearchInput");
    if (searchInput) searchInput.addEventListener("input", (e) => {
      this.state.noteSearch = e.target.value;
      this.render();
      const el = document.getElementById("noteSearchInput");
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
    const addBtn = document.getElementById("addNoteBtn");
    if (addBtn) addBtn.addEventListener("click", () => this.openNoteSheet());
    document.querySelectorAll("[data-open-note]").forEach((el) =>
      el.addEventListener("click", () => this.openNoteSheet(el.dataset.openNote))
    );
  },
  openNoteSheet(editId) {
    const editing = editId ? this.state.notes.find((n) => n.id === editId) : null;
    const recentTx = [...this.state.transactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "নোট সম্পাদনা" : "নতুন নোট"}</h2>
      <form id="noteForm">
        <div class="field"><label>শিরোনাম</label><input type="text" name="title" value="${editing ? this.escape(editing.title) : ""}" placeholder="যেমন: মিটিং এর সারাংশ"/></div>
        <div class="field"><label>বিস্তারিত</label><textarea name="body" rows="5">${editing ? this.escape(editing.body) : ""}</textarea></div>
        ${recentTx.length ? `<div class="field"><label>লেনদেনের সাথে যুক্ত করুন (ঐচ্ছিক)</label>
          <select name="transaction_id"><option value="">— কোনোটি না —</option>
          ${recentTx.map((t) => `<option value="${t.id}" ${editing?.transaction_id === t.id ? "selected" : ""}>${this.formatDate(t.date)} · ${Engine.format(t.amount)} · ${this.categoryById(t.category_id)?.name || ""}</option>`).join("")}
          </select></div>` : ""}
        <button class="btn gold block" type="submit">${editing ? "সংরক্ষণ করুন" : "নোট যোগ করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delNoteBtn">মুছুন</button>` : ""}
      </form>`);
    document.getElementById("noteForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.notes.put({
        id: editing?.id, workspace_id: this.state.activeWorkspaceId,
        title: fd.get("title").trim(), body: fd.get("body").trim(),
        transaction_id: fd.get("transaction_id") || undefined,
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("নোট সংরক্ষণ হয়েছে");
    });
    const del = document.getElementById("delNoteBtn");
    if (del) del.addEventListener("click", async () => {
      await Repo.notes.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("নোট মুছে ফেলা হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 🎯 SAVINGS GOALS (#34)
  // ---------------------------------------------------------
  renderSavingsGoals() {
    const goals = this.state.savingsGoals;
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addGoalBtn">+ নতুন সঞ্চয় লক্ষ্য</button></div>
      <div class="section" style="padding-top:0; display:flex; flex-direction:column; gap:10px;">
        ${goals.length ? goals.map((g) => {
          const p = Engine.savingsGoalProgress(g);
          return `
          <div class="card" data-open-goal="${g.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <div style="font-weight:700;">🎯 ${this.escape(g.name)}</div>
              <div style="font-size:12.5px;color:var(--text-dim);">${Engine.format(g.saved)} / ${Engine.format(g.target)}</div>
            </div>
            <div class="progress ${p.achieved ? "" : ""}"><div style="width:${p.pct}%;${p.achieved ? "background:var(--gold);" : ""}"></div></div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;">
              <span style="font-size:11.5px;color:${p.overdue ? "var(--terracotta)" : "var(--text-dim)"};">
                ${p.achieved ? "🎉 লক্ষ্য অর্জিত হয়েছে" : p.overdue ? "মেয়াদ শেষ হয়ে গেছে" : g.deadline ? `${p.daysLeft} দিন বাকি` : `${p.pct}% সম্পন্ন`}
              </span>
              ${!p.achieved ? `<button class="btn sm gold" data-add-saving="${g.id}">+ জমা করুন</button>` : ""}
            </div>
          </div>`;
        }).join("") : this.emptyState("🎯", "কোনো সঞ্চয় লক্ষ্য নেই", "একটি সঞ্চয় লক্ষ্য তৈরি করুন")}
      </div>`;
  },
  bind_savingsgoals() {
    const addBtn = document.getElementById("addGoalBtn");
    if (addBtn) addBtn.addEventListener("click", () => this.openSavingsGoalSheet());
    document.querySelectorAll("[data-open-goal]").forEach((el) =>
      el.addEventListener("click", (e) => { if (e.target.closest("[data-add-saving]")) return; this.openSavingsGoalSheet(el.dataset.openGoal); })
    );
    document.querySelectorAll("[data-add-saving]").forEach((el) =>
      el.addEventListener("click", (e) => { e.stopPropagation(); this.openAddSavingSheet(el.dataset.addSaving); })
    );
  },
  openSavingsGoalSheet(editId) {
    const editing = editId ? this.state.savingsGoals.find((g) => g.id === editId) : null;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "লক্ষ্য সম্পাদনা" : "নতুন সঞ্চয় লক্ষ্য"}</h2>
      <form id="goalForm">
        <div class="field"><label>লক্ষ্যের নাম</label><input required type="text" name="name" value="${editing ? this.escape(editing.name) : ""}" placeholder="যেমন: হজ্জ্বের জন্য সঞ্চয়"/></div>
        <div class="field"><label>লক্ষ্য পরিমাণ (৳)</label><input required type="number" step="0.01" min="1" name="target" value="${editing ? Engine.toTaka(editing.target) : ""}"/></div>
        <div class="field"><label>বর্তমান জমা (৳)</label><input required type="number" step="0.01" min="0" name="saved" value="${editing ? Engine.toTaka(editing.saved) : "0"}"/></div>
        <div class="field"><label>শেষ তারিখ (ঐচ্ছিক)</label><input type="date" name="deadline" value="${editing?.deadline || ""}"/></div>
        <div class="field"><label>নোট (ঐচ্ছিক)</label><input type="text" name="note" value="${editing ? this.escape(editing.note || "") : ""}"/></div>
        <button class="btn gold block" type="submit">${editing ? "সংরক্ষণ করুন" : "লক্ষ্য তৈরি করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delGoalBtn">মুছুন</button>` : ""}
      </form>`);
    document.getElementById("goalForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.savings_goals.put({
        id: editing?.id, workspace_id: this.state.activeWorkspaceId,
        name: fd.get("name").trim(), target: Engine.toPaisa(fd.get("target")), saved: Engine.toPaisa(fd.get("saved")),
        deadline: fd.get("deadline") || "", note: fd.get("note").trim(),
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("সংরক্ষণ হয়েছে");
    });
    const del = document.getElementById("delGoalBtn");
    if (del) del.addEventListener("click", async () => {
      await Repo.savings_goals.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
    });
  },
  openAddSavingSheet(goalId) {
    const goal = this.state.savingsGoals.find((g) => g.id === goalId);
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${this.escape(goal.name)} — জমা করুন</h2>
      <form id="addSavingForm">
        <div class="field"><label>পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" name="amount"/></div>
        <button class="btn gold block" type="submit">জমা করুন</button>
      </form>`);
    document.getElementById("addSavingForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      goal.saved += Engine.toPaisa(fd.get("amount"));
      await Repo.savings_goals.put(goal);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("জমা সংরক্ষণ হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 🤝 DEBT MANAGEMENT (#35) — receivable (owed to me) / payable (I owe)
  // ---------------------------------------------------------
  renderDebts() {
    const debts = this.state.debts;
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addDebtBtn">+ নতুন দেনা/পাওনা</button></div>
      <div class="section" style="padding-top:0; display:flex; flex-direction:column; gap:10px;">
        ${debts.length ? debts.map((d) => {
          const remaining = Engine.debtRemaining(d);
          const status = Engine.debtStatus(d);
          const badge = { paid: ["পরিশোধিত", "var(--emerald)"], overdue: ["মেয়াদোত্তীর্ণ", "var(--terracotta)"], due: ["বকেয়া", "var(--gold)"] }[status];
          return `
          <div class="card" data-open-debt="${d.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <div style="font-weight:700;">${d.type === "receivable" ? "⬇️ পাওনা" : "⬆️ দেনা"} — ${this.escape(d.person_name)}</div>
              <span class="chip" style="font-size:10.5px;padding:3px 10px;background:${badge[1]};border-color:${badge[1]};color:#fff;">${badge[0]}</span>
            </div>
            <div style="font-size:12.5px;color:var(--text-dim);">মোট ${Engine.format(d.amount)} · পরিশোধিত ${Engine.format(d.paid || 0)} · বাকি ${Engine.format(remaining)}</div>
            ${remaining > 0 ? `<button class="btn sm gold" data-pay-debt="${d.id}" style="margin-top:8px;">পেমেন্ট রেকর্ড করুন</button>` : ""}
          </div>`;
        }).join("") : this.emptyState("🤝", "কোনো দেনা-পাওনা নেই", "রেকর্ড রাখতে দেনা বা পাওনা যোগ করুন")}
      </div>`;
  },
  bind_debts() {
    const addBtn = document.getElementById("addDebtBtn");
    if (addBtn) addBtn.addEventListener("click", () => this.openDebtSheet());
    document.querySelectorAll("[data-open-debt]").forEach((el) =>
      el.addEventListener("click", (e) => { if (e.target.closest("[data-pay-debt]")) return; this.openDebtSheet(el.dataset.openDebt); })
    );
    document.querySelectorAll("[data-pay-debt]").forEach((el) =>
      el.addEventListener("click", (e) => { e.stopPropagation(); this.openDebtPaymentSheet(el.dataset.payDebt); })
    );
  },
  openDebtSheet(editId) {
    const editing = editId ? this.state.debts.find((d) => d.id === editId) : null;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "সম্পাদনা" : "নতুন দেনা/পাওনা"}</h2>
      <form id="debtForm">
        <div class="seg" style="margin-bottom:14px;">
          <button type="button" data-dtype="receivable" class="${(editing?.type || "receivable") === "receivable" ? "active" : ""}">পাওনা (আমাকে দিবে)</button>
          <button type="button" data-dtype="payable" class="${editing?.type === "payable" ? "active out" : ""}">দেনা (আমি দিব)</button>
        </div>
        <input type="hidden" name="type" value="${editing?.type || "receivable"}"/>
        <div class="field"><label>ব্যক্তির নাম</label><input required type="text" name="person_name" value="${editing ? this.escape(editing.person_name) : ""}"/></div>
        <div class="field"><label>মোট পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" name="amount" value="${editing ? Engine.toTaka(editing.amount) : ""}"/></div>
        <div class="field"><label>শেষ তারিখ (ঐচ্ছিক)</label><input type="date" name="due_date" value="${editing?.due_date || ""}"/></div>
        <div class="field"><label>নোট (ঐচ্ছিক)</label><input type="text" name="note" value="${editing ? this.escape(editing.note || "") : ""}"/></div>
        <button class="btn gold block" type="submit">${editing ? "সংরক্ষণ করুন" : "যোগ করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delDebtBtn">মুছুন</button>` : ""}
      </form>`);
    const sheet = document.querySelector(".sheet");
    let curType = editing?.type || "receivable";
    sheet.querySelectorAll("[data-dtype]").forEach((btn) =>
      btn.addEventListener("click", () => {
        curType = btn.dataset.dtype;
        sheet.querySelectorAll("[data-dtype]").forEach((b) => b.classList.toggle("active", b === btn));
        sheet.querySelector('input[name="type"]').value = curType;
      })
    );
    document.getElementById("debtForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.debts.put({
        id: editing?.id, workspace_id: this.state.activeWorkspaceId, type: curType,
        person_name: fd.get("person_name").trim(), amount: Engine.toPaisa(fd.get("amount")),
        paid: editing?.paid || 0, due_date: fd.get("due_date") || "", note: fd.get("note").trim(),
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("সংরক্ষণ হয়েছে");
    });
    const del = document.getElementById("delDebtBtn");
    if (del) del.addEventListener("click", async () => {
      await Repo.debts.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
    });
  },
  openDebtPaymentSheet(debtId) {
    const debt = this.state.debts.find((d) => d.id === debtId);
    const remaining = Engine.debtRemaining(debt);
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${this.escape(debt.person_name)} — পেমেন্ট রেকর্ড</h2>
      <p style="font-size:13px;color:var(--text-dim);margin-bottom:14px;">বর্তমান বাকি: ${Engine.format(remaining)}</p>
      <form id="debtPayForm">
        <div class="field"><label>পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" max="${Engine.toTaka(remaining)}" name="amount" value="${Engine.toTaka(remaining)}"/></div>
        <div class="field"><label>${debt.type === "receivable" ? "যে হিসাবে জমা" : "যে হিসাব থেকে"}</label>
          <select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}">${a.name}</option>`).join("")}</select></div>
        <button class="btn gold block" type="submit">রেকর্ড করুন</button>
      </form>`);
    document.getElementById("debtPayForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const amount = Math.min(remaining, Engine.toPaisa(fd.get("amount")));
      debt.paid = (debt.paid || 0) + amount;
      await Repo.debts.put(debt);
      if (this.state.accounts.length) {
        const isReceivable = debt.type === "receivable";
        const cat = await this.getOrCreateCategory(isReceivable ? "পাওনা আদায়" : "দেনা পরিশোধ", isReceivable ? "income" : "expense", "🤝");
        await Repo.transactions.put({
          workspace_id: this.state.activeWorkspaceId, type: isReceivable ? "income" : "expense",
          amount, category_id: cat.id, account_id: fd.get("account_id"), date: Engine.iso(new Date()),
          note: `${debt.person_name} — দেনা/পাওনা পেমেন্ট`,
        });
      }
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("পেমেন্ট রেকর্ড হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 🧾 BILL MANAGEMENT (#36)
  // ---------------------------------------------------------
  BILL_TYPES: { electricity: "বিদ্যুৎ", water: "পানি", internet: "ইন্টারনেট", rent: "ভাড়া", subscription: "সাবস্ক্রিপশন", custom: "অন্যান্য" },
  renderBills() {
    const bills = [...this.state.bills].sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));
    const today = Engine.iso(new Date());
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addBillBtn">+ নতুন বিল</button></div>
      <div class="section" style="padding-top:0;">
        ${bills.length ? `<div class="ledger">${bills.map((b) => {
          const overdue = !b.paid && b.due_date && b.due_date < today;
          return `
          <div class="ledger-row" data-open-bill="${b.id}">
            <div class="icon">🧾</div>
            <div class="meta"><div class="title">${this.escape(b.name)} ${b.recurring ? "🔁" : ""}</div>
              <div class="subtitle">${this.BILL_TYPES[b.category] || b.category}${b.due_date ? " · শেষ তারিখ " + this.formatDate(b.due_date) : ""}</div></div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="chip ${b.paid ? "active" : ""}" style="font-size:10.5px;padding:3px 10px;${overdue ? "background:var(--terracotta);border-color:var(--terracotta);color:#fff;" : ""}">${b.paid ? "পরিশোধিত" : overdue ? "মেয়াদোত্তীর্ণ" : "বাকি"}</span>
              <span class="amount neutral">${Engine.format(b.amount)}</span>
            </div>
          </div>`;
        }).join("")}</div>` : this.emptyState("🧾", "কোনো বিল নেই", "বিদ্যুৎ, পানি বা অন্য বিল যোগ করুন")}
      </div>`;
  },
  bind_bills() {
    const addBtn = document.getElementById("addBillBtn");
    if (addBtn) addBtn.addEventListener("click", () => this.openBillSheet());
    document.querySelectorAll("[data-open-bill]").forEach((el) =>
      el.addEventListener("click", () => this.openBillSheet(el.dataset.openBill))
    );
  },
  openBillSheet(editId) {
    const editing = editId ? this.state.bills.find((b) => b.id === editId) : null;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "বিল সম্পাদনা" : "নতুন বিল"}</h2>
      <form id="billForm">
        <div class="field"><label>বিলের নাম</label><input required type="text" name="name" value="${editing ? this.escape(editing.name) : ""}" placeholder="যেমন: আগস্টের বিদ্যুৎ বিল"/></div>
        <div class="field"><label>ধরন</label>
          <select name="category">${Object.entries(this.BILL_TYPES).map(([k, v]) => `<option value="${k}" ${editing?.category === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
        <div class="field"><label>পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" name="amount" value="${editing ? Engine.toTaka(editing.amount) : ""}"/></div>
        <div class="field"><label>শেষ তারিখ</label><input type="date" name="due_date" value="${editing?.due_date || ""}"/></div>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:14px;">
          <input type="checkbox" name="recurring" ${editing?.recurring ? "checked" : ""}/> প্রতি মাসে পুনরাবৃত্তি হয়
        </label>
        <div class="field"><label>নোট (ঐচ্ছিক)</label><input type="text" name="note" value="${editing ? this.escape(editing.note || "") : ""}"/></div>
        <button class="btn gold block" type="submit">${editing ? "সংরক্ষণ করুন" : "বিল যোগ করুন"}</button>
        ${editing && !editing.paid ? `<button type="button" class="btn block" style="margin-top:10px;" id="markPaidBtn">পরিশোধিত হিসেবে চিহ্নিত করুন</button>` : ""}
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delBillBtn">মুছুন</button>` : ""}
      </form>`);
    document.getElementById("billForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.bills.put({
        id: editing?.id, workspace_id: this.state.activeWorkspaceId,
        name: fd.get("name").trim(), category: fd.get("category"), amount: Engine.toPaisa(fd.get("amount")),
        due_date: fd.get("due_date") || "", recurring: !!fd.get("recurring"),
        note: fd.get("note").trim(), paid: editing?.paid || false, paid_date: editing?.paid_date || "",
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("সংরক্ষণ হয়েছে");
    });
    const markPaid = document.getElementById("markPaidBtn");
    if (markPaid) markPaid.addEventListener("click", () => this.openMarkBillPaidSheet(editing.id));
    const del = document.getElementById("delBillBtn");
    if (del) del.addEventListener("click", async () => {
      await Repo.bills.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
    });
  },
  openMarkBillPaidSheet(billId) {
    const bill = this.state.bills.find((b) => b.id === billId);
    if (!this.state.accounts.length) { this.toast("প্রথমে একটি হিসাব যোগ করুন"); return; }
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${this.escape(bill.name)} — পরিশোধ</h2>
      <form id="billPayForm">
        <div class="field"><label>যে হিসাব থেকে</label>
          <select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}">${a.name}</option>`).join("")}</select></div>
        <button class="btn gold block" type="submit">পরিশোধিত হিসেবে সংরক্ষণ করুন</button>
      </form>`);
    document.getElementById("billPayForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const cat = await this.getOrCreateCategory(this.BILL_TYPES[bill.category] || "বিল", "expense", "🧾");
      await Repo.transactions.put({
        workspace_id: this.state.activeWorkspaceId, type: "expense", amount: bill.amount,
        category_id: cat.id, account_id: fd.get("account_id"), date: Engine.iso(new Date()), note: `বিল পরিশোধ — ${bill.name}`,
      });
      bill.paid = true; bill.paid_date = Engine.iso(new Date());
      await Repo.bills.put(bill);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("বিল পরিশোধ সংরক্ষণ হয়েছে");
    });
  },

  // ---------------------------------------------------------
  // 📅 WEEKLY REPORT (#24) / 🗓️ YEARLY REPORT (#26) — real Finance Engine data, with line chart (#29)
  // ---------------------------------------------------------
  renderWeeklyReport() {
    const r = Engine.weeklyReport(this.state.transactions);
    const topCat = r.topCategoryId ? this.categoryById(r.topCategoryId) : null;
    return `
      ${this.backLink()}
      <div class="section">
        <div class="tile-grid">
          <div class="tile"><div class="t-label">আয় (৭ দিন)</div><div class="t-value">${Engine.format(r.income)}</div></div>
          <div class="tile"><div class="t-label">খরচ (৭ দিন)</div><div class="t-value">${Engine.format(r.expense)}</div></div>
          <div class="tile"><div class="t-label">সঞ্চয়</div><div class="t-value">${Engine.format(r.savings)}</div></div>
          <div class="tile"><div class="t-label">গড় দৈনিক খরচ</div><div class="t-value">${Engine.format(r.avgExpense)}</div></div>
          <div class="tile"><div class="t-label">সর্বোচ্চ খরচের দিন</div><div class="t-value" style="font-size:13px;">${r.highestDay ? this.formatDate(r.highestDay.date) + " — " + Engine.format(r.highestDay.expense) : "—"}</div></div>
          <div class="tile"><div class="t-label">শীর্ষ বিভাগ</div><div class="t-value" style="font-size:13px;">${topCat ? topCat.icon + " " + topCat.name : "—"}</div></div>
        </div>
      </div>
      <div class="section-title">দৈনিক বিভাজন</div>
      <div class="section" style="padding-top:0;">
        <div class="report-canvas-wrap"><canvas id="weeklyLineCanvas" width="320" height="200" style="width:100%;height:auto;"></canvas>
        <div class="legend"><span class="li"><span class="sw" style="background:var(--emerald)"></span>আয়</span><span class="li"><span class="sw" style="background:var(--terracotta)"></span>খরচ</span></div></div>
      </div>`;
  },
  bind_weeklyreport() { this.drawLineChart("weeklyLineCanvas", Engine.weeklyReport(this.state.transactions).days, (d) => this.formatDate(d.date).split(" ")[0]); },

  renderYearlyReport() {
    const year = this.state._yearlyReportYear || new Date().getFullYear();
    const r = Engine.yearlyReport(this.state.transactions, year);
    const monthNames = ["জানু", "ফেব্রু", "মার্চ", "এপ্রি", "মে", "জুন", "জুলাই", "আগ", "সেপ্ট", "অক্টো", "নভে", "ডিসে"];
    return `
      ${this.backLink()}
      <div class="section" style="display:flex;align-items:center;justify-content:center;gap:16px;">
        <button class="icon-btn" id="prevYearBtn">‹</button>
        <div style="font-weight:700;font-size:16px;">${year}</div>
        <button class="icon-btn" id="nextYearBtn">›</button>
      </div>
      <div class="section" style="padding-top:0;">
        <div class="tile-grid">
          <div class="tile"><div class="t-label">বার্ষিক আয়</div><div class="t-value">${Engine.format(r.income)}</div></div>
          <div class="tile"><div class="t-label">বার্ষিক খরচ</div><div class="t-value">${Engine.format(r.expense)}</div></div>
          <div class="tile"><div class="t-label">বার্ষিক সঞ্চয়</div><div class="t-value">${Engine.format(r.savings)}</div></div>
          <div class="tile"><div class="t-label">সর্বোচ্চ খরচের মাস</div><div class="t-value" style="font-size:13px;">${r.highestMonth ? monthNames[r.highestMonth.month] + " — " + Engine.format(r.highestMonth.expense) : "—"}</div></div>
          <div class="tile"><div class="t-label">সর্বনিম্ন খরচের মাস</div><div class="t-value" style="font-size:13px;">${r.lowestMonth ? monthNames[r.lowestMonth.month] + " — " + Engine.format(r.lowestMonth.expense) : "—"}</div></div>
        </div>
      </div>
      <div class="section-title">মাস অনুযায়ী আয়-ব্যয়</div>
      <div class="section" style="padding-top:0;">
        <div class="report-canvas-wrap"><canvas id="yearlyLineCanvas" width="320" height="200" style="width:100%;height:auto;"></canvas>
        <div class="legend"><span class="li"><span class="sw" style="background:var(--emerald)"></span>আয়</span><span class="li"><span class="sw" style="background:var(--terracotta)"></span>খরচ</span></div></div>
      </div>`;
  },
  bind_yearlyreport() {
    const year = this.state._yearlyReportYear || new Date().getFullYear();
    const r = Engine.yearlyReport(this.state.transactions, year);
    const monthNames = ["জানু", "ফেব্রু", "মার্চ", "এপ্রি", "মে", "জুন", "জুলাই", "আগ", "সেপ্ট", "অক্টো", "নভে", "ডিসে"];
    this.drawLineChart("yearlyLineCanvas", r.months, (m) => monthNames[m.month]);
    const prevBtn = document.getElementById("prevYearBtn");
    if (prevBtn) prevBtn.addEventListener("click", () => { this.state._yearlyReportYear = year - 1; this.render(); });
    const nextBtn = document.getElementById("nextYearBtn");
    if (nextBtn) nextBtn.addEventListener("click", () => { this.state._yearlyReportYear = year + 1; this.render(); });
  },
  // Shared line-chart renderer (#29) — reuses the same canvas approach as the bar chart in Reports.
  drawLineChart(canvasId, points, labelFn) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const max = Math.max(1, ...points.map((p) => Math.max(p.income, p.expense)));
    const chartW = canvas.width - 20, chartH = canvas.height - 30;
    const stepX = chartW / Math.max(1, points.length - 1);
    const plot = (key, color) => {
      ctx.beginPath();
      points.forEach((p, i) => {
        const x = 10 + i * stepX;
        const y = 10 + chartH - (p[key] / max) * chartH;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
      points.forEach((p, i) => {
        const x = 10 + i * stepX; const y = 10 + chartH - (p[key] / max) * chartH;
        ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
      });
    };
    plot("income", "#1F6F5C");
    plot("expense", "#B4483A");
    ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--text-dim");
    ctx.font = "9px sans-serif"; ctx.textAlign = "center";
    points.forEach((p, i) => {
      if (points.length > 15 && i % Math.ceil(points.length / 8) !== 0) return; // thin out labels on dense charts
      ctx.fillText(labelFn(p), 10 + i * stepX, canvas.height - 4);
    });
  },

  // ---------------------------------------------------------
  // 🔁 RECURRING TRANSACTIONS (#38) — duplicate-safe generation
  // ---------------------------------------------------------
  FREQUENCY_LABELS: { daily: "প্রতিদিন", weekly: "প্রতি সপ্তাহে", monthly: "প্রতি মাসে", yearly: "প্রতি বছর", custom: "কাস্টম (দিন)" },

  // Called every time a workspace is (re)entered. For each ACTIVE recurring template,
  // computes every occurrence date up to today and creates a transaction for any date
  // that doesn't already have one — checked via recurring_id+date, so calling this
  // repeatedly (every reload/switch) can never create the same occurrence twice.
  async generateDueRecurringTransactions() {
    const today = Engine.iso(new Date());
    for (const r of this.state.recurringTx) {
      if (!r.active) continue;
      const occurrences = Engine.recurringOccurrences(r, today);
      for (const date of occurrences) {
        const exists = this.state.transactions.some((t) => t.recurring_id === r.id && t.date === date);
        if (exists) continue;
        const tx = await Repo.transactions.put({
          workspace_id: this.state.activeWorkspaceId, type: r.type, amount: r.amount,
          category_id: r.category_id, account_id: r.account_id, date,
          note: r.note || r.name, recurring_id: r.id,
        });
        this.state.transactions.push(tx);
      }
    }
  },

  renderRecurring() {
    const items = this.state.recurringTx;
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addRecurringBtn">+ নতুন রিকারিং লেনদেন</button></div>
      <div class="section" style="padding-top:0;">
        ${items.length ? `<div class="ledger">${items.map((r) => {
          const cat = this.categoryById(r.category_id);
          return `
          <div class="ledger-row" data-open-recurring="${r.id}">
            <div class="icon">${r.active ? "🔁" : "⏸️"}</div>
            <div class="meta"><div class="title">${this.escape(r.name)}</div>
              <div class="subtitle">${this.FREQUENCY_LABELS[r.frequency]} · ${cat?.name || ""} · ${r.active ? "সক্রিয়" : "নিষ্ক্রিয়"}</div></div>
            <div class="amount ${r.type === "income" ? "in" : "out"}">${Engine.format(r.amount)}</div>
          </div>`;
        }).join("")}</div>` : this.emptyState("🔁", "কোনো রিকারিং লেনদেন নেই", "বিল বা বেতনের মতো পুনরাবৃত্ত লেনদেন স্বয়ংক্রিয় করুন")}
      </div>`;
  },
  bind_recurring() {
    const btn = document.getElementById("addRecurringBtn");
    if (btn) btn.addEventListener("click", () => this.openRecurringSheet());
    document.querySelectorAll("[data-open-recurring]").forEach((el) =>
      el.addEventListener("click", () => this.openRecurringSheet(el.dataset.openRecurring))
    );
  },
  openRecurringSheet(editId) {
    const editing = editId ? this.state.recurringTx.find((r) => r.id === editId) : null;
    const type = editing?.type || "expense";
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "সম্পাদনা" : "নতুন রিকারিং লেনদেন"}</h2>
      <form id="recurringForm">
        <div class="field"><label>নাম</label><input required type="text" name="name" value="${editing ? this.escape(editing.name) : ""}" placeholder="যেমন: বাড়ি ভাড়া"/></div>
        <div class="seg" style="margin-bottom:14px;">
          <button type="button" data-rtype="income" class="${type === "income" ? "active" : ""}">আয়</button>
          <button type="button" data-rtype="expense" class="${type === "expense" ? "active out" : ""}">খরচ</button>
        </div>
        <input type="hidden" name="type" value="${type}"/>
        <div class="field"><label>পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" name="amount" value="${editing ? Engine.toTaka(editing.amount) : ""}"/></div>
        <div class="field"><label>বিভাগ</label><select name="category_id" id="recurCatSelect">${this.state.categories.filter((c) => c.type === type).map((c) => `<option value="${c.id}" ${editing?.category_id === c.id ? "selected" : ""}>${c.icon} ${c.name}</option>`).join("")}</select></div>
        <div class="field"><label>হিসাব</label><select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}" ${editing?.account_id === a.id ? "selected" : ""}>${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>পুনরাবৃত্তি</label><select name="frequency" id="freqSelect">${Object.entries(this.FREQUENCY_LABELS).map(([k, v]) => `<option value="${k}" ${(editing?.frequency || "monthly") === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
        <div class="field" id="intervalField" style="${(editing?.frequency || "monthly") === "custom" ? "" : "display:none;"}"><label>প্রতি কত দিন পর</label><input type="number" min="1" name="interval_days" value="${editing?.interval_days || 30}"/></div>
        <div class="field"><label>শুরুর তারিখ</label><input required type="date" name="start_date" value="${editing?.start_date || Engine.iso(new Date())}"/></div>
        <div class="field"><label>শেষ তারিখ (ঐচ্ছিক)</label><input type="date" name="end_date" value="${editing?.end_date || ""}"/></div>
        <div class="field"><label>নোট (ঐচ্ছিক)</label><input type="text" name="note" value="${editing ? this.escape(editing.note || "") : ""}"/></div>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:14px;"><input type="checkbox" name="active" ${editing ? (editing.active ? "checked" : "") : "checked"}/> সক্রিয়</label>
        <button class="btn gold block" type="submit">${editing ? "সংরক্ষণ করুন" : "তৈরি করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delRecurringBtn">মুছুন</button>` : ""}
      </form>`);
    const sheet = document.querySelector(".sheet");
    let curType = type;
    sheet.querySelectorAll("[data-rtype]").forEach((btn) =>
      btn.addEventListener("click", () => {
        curType = btn.dataset.rtype;
        sheet.querySelectorAll("[data-rtype]").forEach((b) => b.classList.toggle("active", b === btn));
        sheet.querySelector('input[name="type"]').value = curType;
        document.getElementById("recurCatSelect").innerHTML = this.state.categories.filter((c) => c.type === curType).map((c) => `<option value="${c.id}">${c.icon} ${c.name}</option>`).join("");
      })
    );
    document.getElementById("freqSelect").addEventListener("change", (e) => {
      document.getElementById("intervalField").style.display = e.target.value === "custom" ? "" : "none";
    });
    document.getElementById("recurringForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!this.state.accounts.length) { this.toast("প্রথমে একটি হিসাব যোগ করুন"); return; }
      const fd = new FormData(e.target);
      await Repo.recurring_transactions.put({
        id: editing?.id, workspace_id: this.state.activeWorkspaceId,
        name: fd.get("name").trim(), type: curType, amount: Engine.toPaisa(fd.get("amount")),
        category_id: fd.get("category_id"), account_id: fd.get("account_id"),
        frequency: fd.get("frequency"), interval_days: +fd.get("interval_days") || 30,
        start_date: fd.get("start_date"), end_date: fd.get("end_date") || "",
        note: fd.get("note").trim(), active: !!fd.get("active"),
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("সংরক্ষণ হয়েছে — নির্ধারিত তারিখে স্বয়ংক্রিয় লেনদেন তৈরি হবে");
    });
    const del = document.getElementById("delRecurringBtn");
    if (del) del.addEventListener("click", async () => {
      await Repo.recurring_transactions.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
    });
  },

  // ---------------------------------------------------------
  // ⚡ TRANSACTION TEMPLATES (#92)
  // ---------------------------------------------------------
  renderTemplates() {
    const items = this.state.templates;
    return `
      ${this.backLink()}
      <div class="section"><button class="btn gold block" id="addTemplateBtn">+ নতুন টেমপ্লেট</button></div>
      <div class="section" style="padding-top:0;">
        ${items.length ? `<div class="ledger">${items.map((t) => {
          const cat = this.categoryById(t.category_id);
          return `
          <div class="ledger-row">
            <div class="icon">⚡</div>
            <div class="meta" data-edit-template="${t.id}"><div class="title">${this.escape(t.name)}</div>
              <div class="subtitle">${cat?.name || ""} · ${Engine.format(t.amount)}</div></div>
            <button class="btn sm gold" data-use-template="${t.id}">ব্যবহার করুন</button>
          </div>`;
        }).join("")}</div>` : this.emptyState("⚡", "কোনো টেমপ্লেট নেই", "বারবার করা লেনদেন টেমপ্লেট হিসেবে সেভ করুন")}
      </div>`;
  },
  bind_templates() {
    const btn = document.getElementById("addTemplateBtn");
    if (btn) btn.addEventListener("click", () => this.openTemplateSheet());
    document.querySelectorAll("[data-edit-template]").forEach((el) =>
      el.addEventListener("click", () => this.openTemplateSheet(el.dataset.editTemplate))
    );
    document.querySelectorAll("[data-use-template]").forEach((el) =>
      el.addEventListener("click", (e) => { e.stopPropagation(); this.useTemplate(el.dataset.useTemplate); })
    );
  },
  openTemplateSheet(editId) {
    const editing = editId ? this.state.templates.find((t) => t.id === editId) : null;
    const type = editing?.type || "expense";
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${editing ? "টেমপ্লেট সম্পাদনা" : "নতুন টেমপ্লেট"}</h2>
      <form id="templateForm">
        <div class="field"><label>টেমপ্লেটের নাম</label><input required type="text" name="name" value="${editing ? this.escape(editing.name) : ""}" placeholder="যেমন: দুপুরের খাবার"/></div>
        <div class="seg" style="margin-bottom:14px;">
          <button type="button" data-ttype="income" class="${type === "income" ? "active" : ""}">আয়</button>
          <button type="button" data-ttype="expense" class="${type === "expense" ? "active out" : ""}">খরচ</button>
        </div>
        <input type="hidden" name="type" value="${type}"/>
        <div class="field"><label>পরিমাণ (৳)</label><input required type="number" step="0.01" min="0.01" name="amount" value="${editing ? Engine.toTaka(editing.amount) : ""}"/></div>
        <div class="field"><label>বিভাগ</label><select name="category_id" id="templateCatSelect">${this.state.categories.filter((c) => c.type === type).map((c) => `<option value="${c.id}" ${editing?.category_id === c.id ? "selected" : ""}>${c.icon} ${c.name}</option>`).join("")}</select></div>
        <div class="field"><label>হিসাব</label><select name="account_id">${this.state.accounts.map((a) => `<option value="${a.id}" ${editing?.account_id === a.id ? "selected" : ""}>${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>নোট (ঐচ্ছিক)</label><input type="text" name="note" value="${editing ? this.escape(editing.note || "") : ""}"/></div>
        <button class="btn gold block" type="submit">${editing ? "সংরক্ষণ করুন" : "টেমপ্লেট তৈরি করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="delTemplateBtn">মুছুন</button>` : ""}
      </form>`);
    const sheet = document.querySelector(".sheet");
    let curType = type;
    sheet.querySelectorAll("[data-ttype]").forEach((btn) =>
      btn.addEventListener("click", () => {
        curType = btn.dataset.ttype;
        sheet.querySelectorAll("[data-ttype]").forEach((b) => b.classList.toggle("active", b === btn));
        sheet.querySelector('input[name="type"]').value = curType;
        document.getElementById("templateCatSelect").innerHTML = this.state.categories.filter((c) => c.type === curType).map((c) => `<option value="${c.id}">${c.icon} ${c.name}</option>`).join("");
      })
    );
    document.getElementById("templateForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!this.state.accounts.length) { this.toast("প্রথমে একটি হিসাব যোগ করুন"); return; }
      const fd = new FormData(e.target);
      await Repo.transaction_templates.put({
        id: editing?.id, workspace_id: this.state.activeWorkspaceId,
        name: fd.get("name").trim(), type: curType, amount: Engine.toPaisa(fd.get("amount")),
        category_id: fd.get("category_id"), account_id: fd.get("account_id"), note: fd.get("note").trim(),
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("টেমপ্লেট সংরক্ষণ হয়েছে");
    });
    const del = document.getElementById("delTemplateBtn");
    if (del) del.addEventListener("click", async () => {
      await Repo.transaction_templates.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
    });
  },
  async useTemplate(id) {
    const t = this.state.templates.find((x) => x.id === id);
    if (!t) return;
    await Repo.transactions.put({
      workspace_id: this.state.activeWorkspaceId, type: t.type, amount: t.amount,
      category_id: t.category_id, account_id: t.account_id, date: Engine.iso(new Date()), note: t.note || t.name,
    });
    await this.enterActiveWorkspace();
    this.render();
    this.toast(`"${t.name}" থেকে লেনদেন যোগ হয়েছে`);
  },

  // ---------------------------------------------------------
  // 🕵️ AUDIT LOG UI (#63) — browses existing audit_logs; never deletes records
  // ---------------------------------------------------------
  AUDIT_ACTION_LABELS: { approve_expense: "খরচ অনুমোদন", reject_expense: "খরচ প্রত্যাখ্যান" },

  renderAuditLog() {
    const q = (this.state.auditSearch || "").trim().toLowerCase();
    let logs = [...this.state.auditLogs].sort((a, b) => b.at - a.at);
    const actions = [...new Set(this.state.auditLogs.map((l) => l.action))];
    if (this.state.auditActionFilter) logs = logs.filter((l) => l.action === this.state.auditActionFilter);
    if (q) logs = logs.filter((l) => (l.action + " " + (l.ref_id || "")).toLowerCase().includes(q));
    return `
      ${this.backLink()}
      <div class="section">
        <input type="text" id="auditSearchInput" value="${this.escape(this.state.auditSearch || "")}" placeholder="🔍 অ্যাকশন বা আইডি খুঁজুন..."
          style="width:100%;box-sizing:border-box;padding:11px 13px;border:1px solid var(--line);border-radius:11px;background:var(--bg-elev);"/>
      </div>
      ${actions.length ? `<div class="chip-row">
        <button class="chip ${!this.state.auditActionFilter ? "active" : ""}" data-audit-filter="">সব</button>
        ${actions.map((a) => `<button class="chip ${this.state.auditActionFilter === a ? "active" : ""}" data-audit-filter="${a}">${this.AUDIT_ACTION_LABELS[a] || a}</button>`).join("")}
      </div>` : ""}
      <div class="section">
        ${logs.length ? `<div class="ledger">${logs.map((l) => `
          <div class="ledger-row" data-open-audit="${l.id}">
            <div class="icon">🕵️</div>
            <div class="meta"><div class="title">${this.AUDIT_ACTION_LABELS[l.action] || l.action}</div>
              <div class="subtitle">${new Date(l.at).toLocaleString("bn-BD")}</div></div>
          </div>`).join("")}</div>` : this.emptyState("🕵️", "কোনো অডিট লগ নেই", "গুরুত্বপূর্ণ কাজ (যেমন খরচ অনুমোদন) করলে এখানে রেকর্ড হবে")}
      </div>`;
  },
  bind_auditlog() {
    const input = document.getElementById("auditSearchInput");
    if (input) input.addEventListener("input", (e) => {
      this.state.auditSearch = e.target.value;
      this.render();
      const el = document.getElementById("auditSearchInput");
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
    document.querySelectorAll("[data-audit-filter]").forEach((el) =>
      el.addEventListener("click", () => { this.state.auditActionFilter = el.dataset.auditFilter; this.render(); })
    );
    document.querySelectorAll("[data-open-audit]").forEach((el) =>
      el.addEventListener("click", () => this.openAuditDetailSheet(el.dataset.openAudit))
    );
  },
  openAuditDetailSheet(id) {
    const log = this.state.auditLogs.find((l) => l.id === id);
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>অডিট বিবরণ</h2>
      <div class="card" style="display:flex;flex-direction:column;gap:10px;font-size:13.5px;">
        <div><strong>অ্যাকশন:</strong> ${this.AUDIT_ACTION_LABELS[log.action] || log.action}</div>
        <div><strong>সময়:</strong> ${new Date(log.at).toLocaleString("bn-BD")}</div>
        <div><strong>এনটিটি আইডি:</strong> ${log.ref_id || "—"}</div>
        <div><strong>ব্যবহারকারী:</strong> আপনি (এটি একটি স্থানীয় একক-ব্যবহারকারী অ্যাপ)</div>
        <div style="font-size:11.5px;color:var(--text-dim);border-top:1px dashed var(--line);padding-top:8px;">পুরনো/নতুন মান এই সংস্করণে রেকর্ড করা হয় না — শুধু অ্যাকশন, এনটিটি ও সময় সংরক্ষিত হয়</div>
      </div>`);
  },

  // ---------------------------------------------------------
  // 🛡️ PRIVACY DASHBOARD (#85) / PRIVACY POLICY (#86) — accurate, no unsupported claims
  // ---------------------------------------------------------
  renderPrivacyDashboard() {
    return `
      ${this.backLink("সেটিংস")}
      <div class="section">
        <div class="card" style="display:flex;flex-direction:column;gap:12px;">
          <div><strong>🔒 লোকাল-ফার্স্ট আর্কিটেকচার</strong><div style="font-size:12.5px;color:var(--text-dim);margin-top:4px;">আপনার সব ডেটা শুধুমাত্র এই ডিভাইসের ব্রাউজার স্টোরেজে (IndexedDB) সংরক্ষিত থাকে। কোনো ক্লাউড সার্ভারে পাঠানো হয় না, কোনো থার্ড-পার্টি অ্যানালিটিক্স নেই।</div></div>
          <div id="storageStatus" style="font-size:13px;">🔍 স্টোরেজ তথ্য লোড হচ্ছে...</div>
          <div style="font-size:13px;"><strong>🔐 অ্যাপ লক:</strong> <span id="lockStatusText">লোড হচ্ছে...</span></div>
          <div style="font-size:13px;"><strong>🔔 নোটিফিকেশন অনুমতি:</strong> <span id="notifPermText">লোড হচ্ছে...</span></div>
          <div style="font-size:13px;"><strong>📷 ক্যামেরা অনুমতি:</strong> <span style="color:var(--text-dim);">আলাদাভাবে সনাক্তযোগ্য নয় — ছবি তোলার সময় ব্রাউজার নিজে অনুমতি চায়</span></div>
          <div style="font-size:13px;"><strong>💾 ব্যাকআপ:</strong> <span style="color:var(--text-dim);">এই অ্যাপ শেষ ব্যাকআপের সময় ট্র্যাক করে না — নিয়মিত ম্যানুয়ালি ব্যাকআপ নেওয়ার পরামর্শ দেওয়া হচ্ছে</span></div>
        </div>
      </div>
      <div class="section" style="display:flex;flex-direction:column;gap:10px;">
        <button class="btn outline block" id="gotoSettingsFromPrivacy">ব্যাকআপ / এক্সপোর্ট / ডিলিট অপশনে যান</button>
        <button class="btn outline block" id="viewPrivacyPolicyBtn">প্রাইভেসি পলিসি দেখুন</button>
      </div>`;
  },
  bind_privacy() {
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage.estimate().then((est) => {
        const el = document.getElementById("storageStatus");
        if (el && est.usage != null) el.innerHTML = `<strong>💽 ব্যবহৃত স্টোরেজ:</strong> আনুমানিক ${(est.usage / 1024 / 1024).toFixed(2)} MB`;
      }).catch(() => {});
    } else {
      const el = document.getElementById("storageStatus");
      if (el) el.textContent = "💽 এই ব্রাউজারে স্টোরেজ পরিমাপ সমর্থিত নয়";
    }
    const lockText = document.getElementById("lockStatusText");
    if (lockText) {
      const m = this.state.settings.lock_method;
      lockText.textContent = (!m || m === "none") ? "বন্ধ আছে" : `${this.LOCK_METHOD_LABELS[m]} চালু আছে${this.state.settings.biometric_enabled ? " + বায়োমেট্রিক" : ""}`;
    }
    const notifText = document.getElementById("notifPermText");
    if (notifText) {
      if ("Notification" in window) notifText.textContent = { granted: "অনুমোদিত", denied: "প্রত্যাখ্যাত", default: "এখনো জিজ্ঞাসা করা হয়নি" }[Notification.permission];
      else notifText.textContent = "এই ব্রাউজারে সমর্থিত নয়";
    }
    const goBtn = document.getElementById("gotoSettingsFromPrivacy");
    if (goBtn) goBtn.addEventListener("click", () => { this.state.route = "settings"; this.render(); });
    const policyBtn = document.getElementById("viewPrivacyPolicyBtn");
    if (policyBtn) policyBtn.addEventListener("click", () => { this.state.route = "privacypolicy"; this.render(); });
  },
  renderPrivacyPolicy() {
    return `
      ${this.backLink("প্রাইভেসি")}
      <div class="section">
        <div class="card" style="display:flex;flex-direction:column;gap:14px;font-size:13.5px;line-height:1.7;">
          <div><strong>স্থানীয় সংরক্ষণ</strong><br/>হিসাবঘর অ্যাপের সব ডেটা (হিসাব, লেনদেন, ছবি, নোট ইত্যাদি) শুধুমাত্র আপনার ডিভাইসের ব্রাউজার স্টোরেজে (IndexedDB) থাকে।</div>
          <div><strong>কোনো ক্লাউড সিঙ্ক নেই</strong><br/>এই অ্যাপ কোনো সার্ভারে ডেটা পাঠায় না, কোনো অ্যাকাউন্ট তৈরি করতে হয় না।</div>
          <div><strong>ক্যামেরা ব্যবহার</strong><br/>শুধুমাত্র আপনি খাতার ছবি বা প্রোফাইল ছবি তুলতে চাইলে ব্রাউজার ক্যামেরা অ্যাক্সেসের অনুমতি চায়। ছবি সরাসরি আপনার ডিভাইসে সংরক্ষিত হয়।</div>
          <div><strong>ছবি সংরক্ষণ</strong><br/>সব ছবি (খাতা, প্রোফাইল) IndexedDB-তে সংরক্ষিত হয় — কোনো বাহ্যিক সার্ভারে আপলোড হয় না।</div>
          <div><strong>নোটিফিকেশন</strong><br/>ব্রাউজার নোটিফিকেশন অনুমতি দিলে শুধুমাত্র স্থানীয়ভাবে (এই ডিভাইসেই) রিমাইন্ডার দেখানো হয়।</div>
          <div><strong>ব্যাকআপ ও পুনরুদ্ধার</strong><br/>ব্যাকআপ ফাইল আপনার ডিভাইসে ডাউনলোড হয় — আপনি নিজে সেটা সংরক্ষণ বা শেয়ার করেন। এনক্রিপ্টেড ব্যাকআপে AES-GCM এনক্রিপশন ব্যবহৃত হয়।</div>
          <div><strong>ডেটা মুছে ফেলা</strong><br/>অ্যাপ আনইনস্টল করলে বা ব্রাউজার ডেটা ক্লিয়ার করলে সব তথ্য স্থায়ীভাবে মুছে যাবে — কোনো ক্লাউড কপি থাকে না, তাই ব্যাকআপ ছাড়া পুনরুদ্ধার সম্ভব নয়।</div>
          <div><strong>নিরাপত্তার সীমাবদ্ধতা</strong><br/>পিন/পাসওয়ার্ড/প্যাটার্ন লক এই ডিভাইসেই যাচাই হয় — এটি একটি সাধারণ সুরক্ষা স্তর, ব্যাংকিং-গ্রেড নিরাপত্তা নয়।</div>
        </div>
      </div>`;
  },

  // ---------------------------------------------------------
  // 🔎 GLOBAL SEARCH (#96) — searches across every entity type, workspace-scoped
  // ---------------------------------------------------------
  _computeGlobalSearchResults(q) {
    const results = [];
    this.state.transactions.forEach((t) => {
      const cat = this.categoryById(t.category_id), acc = this.accountById(t.account_id);
      const hay = [Engine.toTaka(t.amount).toString(), cat?.name, acc?.name, t.note, t.date].filter(Boolean).join(" ").toLowerCase();
      if (hay.includes(q)) results.push({ type: "লেনদেন", icon: "📜", title: `${cat?.name || ""} — ${Engine.format(t.amount)}`, sub: this.formatDate(t.date), goto: () => this.openTxSheet(null, t.id) });
    });
    this.state.accounts.forEach((a) => { if (a.name.toLowerCase().includes(q)) results.push({ type: "হিসাব", icon: "🏦", title: a.name, sub: this.ACCOUNT_TYPE_LABELS[a.type] || a.type, goto: () => this.openAccountSheet(a.id) }); });
    this.state.categories.forEach((c) => { if (c.name.toLowerCase().includes(q)) results.push({ type: "বিভাগ", icon: c.icon, title: c.name, sub: c.type === "income" ? "আয়" : "খরচ", goto: () => this.openCategorySheet(c.id) }); });
    this.state.notes.forEach((n) => { if (((n.title || "") + " " + (n.body || "")).toLowerCase().includes(q)) results.push({ type: "নোট", icon: "📝", title: n.title || "শিরোনামহীন", sub: (n.body || "").slice(0, 40), goto: () => this.openNoteSheet(n.id) }); });
    [...this.membersByRole("customer"), ...this.membersByRole("supplier")].forEach((m) => { if (m.name.toLowerCase().includes(q)) results.push({ type: m.role === "customer" ? "গ্রাহক" : "সরবরাহকারী", icon: "🧑", title: m.name, sub: m.phone || "", goto: () => this.openPaymentSheet(m.id) }); });
    this.state.inventory.forEach((i) => { if (i.name.toLowerCase().includes(q)) results.push({ type: "পণ্য", icon: "📦", title: i.name, sub: `মজুদ: ${i.stock_qty || 0}`, goto: () => this.openItemSheet(i.id) }); });
    this.state.documents.forEach((d) => { if ((d.name || "").toLowerCase().includes(q)) results.push({ type: "ডকুমেন্ট", icon: "📸", title: d.name, sub: `${d.year}/${d.month}`, goto: () => this.openPhotoViewer(d.id) }); });
    return results;
  },
  renderGlobalSearch() {
    const q = (this.state.globalSearchQuery || "").trim().toLowerCase();
    const results = q ? this._computeGlobalSearchResults(q) : [];
    return `
      ${this.backLink()}
      <div class="section">
        <input type="text" id="globalSearchInput" value="${this.escape(this.state.globalSearchQuery || "")}" placeholder="🔍 লেনদেন, হিসাব, বিভাগ, নোট, গ্রাহক, পণ্য, ডকুমেন্ট খুঁজুন..."
          style="width:100%;box-sizing:border-box;padding:12px 14px;border:1px solid var(--line);border-radius:11px;background:var(--bg-elev);"/>
      </div>
      <div class="section" style="padding-top:0;">
        ${!q ? this.emptyState("🔎", "টাইপ করা শুরু করুন", "পুরো ওয়ার্কস্পেস জুড়ে একসাথে খোঁজা যাবে")
          : results.length ? `<div class="ledger">${results.map((r, i) => `
            <div class="ledger-row" data-search-result="${i}">
              <div class="icon">${r.icon}</div>
              <div class="meta"><div class="title">${this.escape(r.title)}</div><div class="subtitle">${r.type} · ${this.escape(r.sub || "")}</div></div>
            </div>`).join("")}</div>`
            : this.emptyState("🔎", "কিছু পাওয়া যায়নি", "ভিন্ন কিছু দিয়ে চেষ্টা করুন")}
      </div>`;
  },
  bind_globalsearch() {
    const input = document.getElementById("globalSearchInput");
    if (input) {
      input.addEventListener("input", (e) => {
        this.state.globalSearchQuery = e.target.value;
        this.render();
        const el = document.getElementById("globalSearchInput");
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      });
    }
    const q = (this.state.globalSearchQuery || "").trim().toLowerCase();
    if (!q) return;
    const results = this._computeGlobalSearchResults(q);
    document.querySelectorAll("[data-search-result]").forEach((el) => {
      const idx = +el.dataset.searchResult;
      el.addEventListener("click", () => results[idx]?.goto());
    });
  },

  toggleHideBalance() {
    this.state.settings.hide_balance = !this.state.settings.hide_balance;
    this.saveSettings();
    this.render();
  },

  toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  },

  // ===========================================================
  // SHEETS
  // ===========================================================
  openSheet(html) {
    const host = document.getElementById("sheetHost");
    host.innerHTML = `<div class="sheet">${html}</div>`;
    host.classList.add("open");
    host.onclick = (e) => { if (e.target === host) this.closeSheet(); };
  },
  closeSheet() {
    const host = document.getElementById("sheetHost");
    host.classList.remove("open");
    // Guard against a stale clear: if a *new* sheet opened again before this
    // timeout fires (its close overlapped with the next open), don't wipe it.
    setTimeout(() => {
      if (!host.classList.contains("open")) host.innerHTML = "";
    }, 200);
  },

  // ---- Add/Edit Transaction ----
  openTxSheet(presetType, editId) {
    const editing = editId ? this.state.transactions.find((t) => t.id === editId) : null;
    const type = editing?.type || presetType || "expense";
    const cats = this.state.categories.filter((c) => c.type === type).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    const accs = this.state.accounts;

    const html = `
      <div class="sheet-handle"></div>
      <h2>${editing ? "লেনদেন সম্পাদনা" : "নতুন লেনদেন"}</h2>
      <div class="seg" style="margin-bottom:16px;">
        <button type="button" data-type="income" class="${type === "income" ? "active" : ""}">আয়</button>
        <button type="button" data-type="expense" class="${type === "expense" ? "active" : ""} out">খরচ</button>
      </div>
      <form id="txForm">
        <div class="field"><label>পরিমাণ (৳)</label>
          <input required type="number" step="0.01" min="0.01" name="amount" inputmode="decimal"
            value="${editing ? Engine.toTaka(editing.amount) : ""}" placeholder="0.00"/></div>
        <div class="field"><label>বিভাগ</label>
          ${!editing ? this._recentCategoryChipsHTML(type) : ""}
          <select name="category_id" id="catSelect">
            ${cats.map((c) => `<option value="${c.id}" ${editing?.category_id === c.id ? "selected" : ""}>${c.icon} ${c.name}</option>`).join("")}
          </select></div>
        <div class="field"><label>হিসাব</label>
          <select name="account_id">
            ${accs.map((a) => `<option value="${a.id}" ${editing?.account_id === a.id ? "selected" : ""}>${a.name}</option>`).join("")}
          </select></div>
        <div class="field"><label>তারিখ</label>
          <input required type="date" name="date" value="${editing?.date || Engine.iso(new Date())}"/></div>
        <div class="field"><label>নোট (ঐচ্ছিক)</label>
          <input type="text" name="note" value="${editing?.note || ""}" placeholder="বিস্তারিত লিখুন"/></div>
        ${this.state.tags.length ? `
        <div class="field"><label>ট্যাগ (ঐচ্ছিক)</label>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${this.state.tags.map((t) => `<label class="chip ${(editing?.tag_ids || []).includes(t.id) ? "active" : ""}" style="cursor:pointer;">
              <input type="checkbox" name="tag_ids" value="${t.id}" ${(editing?.tag_ids || []).includes(t.id) ? "checked" : ""} class="hidden"/>${this.escape(t.name)}
            </label>`).join("")}
          </div>
        </div>` : ""}
        ${["madrasa", "mosque", "school"].includes(this.activeWorkspace?.type) && this.state.funds.length ? `
        <div class="field"><label>ফান্ড (ঐচ্ছিক)</label>
          <select name="fund_id"><option value="">— নির্বাচন করুন —</option>${this.state.funds.map((f) => `<option value="${f.id}" ${editing?.fund_id === f.id ? "selected" : ""}>${f.name}</option>`).join("")}</select></div>` : ""}
        ${["madrasa", "mosque", "school"].includes(this.activeWorkspace?.type) ? `
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:14px;">
          <input type="checkbox" name="needs_approval" id="needsApprovalChk" ${editing?.status === "pending" ? "checked" : ""}/>
          অনুমোদনের জন্য পাঠান (ম্যানেজিং কমিটি রিভিউ করবে)
        </label>` : ""}
        <button class="btn block" type="submit">${editing ? "সংরক্ষণ করুন" : "যোগ করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="deleteTxBtn">মুছে ফেলুন</button>` : ""}
      </form>`;
    this.openSheet(html);

    const sheet = document.querySelector(".sheet");
    let curType = type;
    const bindRecentChips = () => {
      sheet.querySelectorAll("[data-recent-cat]").forEach((chip) =>
        chip.addEventListener("click", () => { document.getElementById("catSelect").value = chip.dataset.recentCat; })
      );
    };
    bindRecentChips();
    sheet.querySelectorAll("[data-type]").forEach((btn) =>
      btn.addEventListener("click", () => {
        curType = btn.dataset.type;
        sheet.querySelectorAll("[data-type]").forEach((b) => b.classList.toggle("active", b === btn));
        const newCats = this.state.categories.filter((c) => c.type === curType);
        document.getElementById("catSelect").innerHTML = newCats.map((c) => `<option value="${c.id}">${c.icon} ${c.name}</option>`).join("");
        if (!editing) {
          const chipsHost = document.getElementById("catSelect").previousElementSibling;
          if (chipsHost && chipsHost.classList.contains("chip-row")) chipsHost.outerHTML = this._recentCategoryChipsHTML(curType);
          else document.getElementById("catSelect").insertAdjacentHTML("beforebegin", this._recentCategoryChipsHTML(curType));
          bindRecentChips();
        }
        const approvalLabel = document.getElementById("needsApprovalChk")?.closest("label");
        if (approvalLabel) approvalLabel.style.display = curType === "expense" ? "flex" : "none";
      })
    );
    sheet.querySelectorAll('input[name="tag_ids"]').forEach((cb) =>
      cb.addEventListener("change", () => cb.closest("label").classList.toggle("active", cb.checked))
    );
    document.getElementById("txForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (!accs.length) { this.toast("প্রথমে একটি হিসাব যোগ করুন"); return; }
      const rec = {
        id: editing?.id,
        workspace_id: this.state.activeWorkspaceId,
        type: curType,
        amount: Engine.toPaisa(fd.get("amount")),
        category_id: fd.get("category_id"),
        account_id: fd.get("account_id"),
        date: fd.get("date"),
        note: fd.get("note")?.trim() || "",
        fund_id: fd.get("fund_id") || undefined,
        tag_ids: fd.getAll("tag_ids"),
      };
      if (curType === "expense" && ["madrasa", "mosque", "school"].includes(this.activeWorkspace?.type)) {
        rec.status = fd.get("needs_approval") ? "pending" : "approved";
      }
      await Repo.transactions.put(rec);
      await this.enterActiveWorkspace();
      this.closeSheet();
      this.render();
      this.toast(editing ? "লেনদেন হালনাগাদ হয়েছে" : "লেনদেন যোগ হয়েছে");
    });
    const delBtn = document.getElementById("deleteTxBtn");
    if (delBtn) delBtn.addEventListener("click", async () => {
      await Repo.transactions.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("লেনদেন মুছে ফেলা হয়েছে");
    });
  },

  // ---- Transfer ----
  openTransferSheet(editId) {
    const editing = editId ? this.state.transfers.find((t) => t.id === editId) : null;
    const accs = this.state.accounts;
    if (accs.length < 2) {
      this.toast("ট্রান্সফারের জন্য কমপক্ষে ২টি হিসাব দরকার");
      return;
    }
    const html = `
      <div class="sheet-handle"></div>
      <h2>🔁 হিসাব ট্রান্সফার</h2>
      <p style="font-size:12px;color:var(--text-dim);margin-bottom:14px;">ট্রান্সফার আয়/খরচ হিসেবে গণনা হবে না।</p>
      <form id="trForm">
        <div class="field"><label>কোথা থেকে</label>
          <select name="from_account_id">${accs.map((a) => `<option value="${a.id}" ${editing?.from_account_id === a.id ? "selected" : ""}>${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>কোথায়</label>
          <select name="to_account_id">${accs.map((a) => `<option value="${a.id}" ${editing?.to_account_id === a.id ? "selected" : ""}>${a.name}</option>`).join("")}</select></div>
        <div class="field"><label>পরিমাণ (৳)</label>
          <input required type="number" step="0.01" min="0.01" name="amount" value="${editing ? Engine.toTaka(editing.amount) : ""}"/></div>
        <div class="field"><label>তারিখ</label>
          <input required type="date" name="date" value="${editing?.date || Engine.iso(new Date())}"/></div>
        <div class="field"><label>নোট (ঐচ্ছিক)</label><input type="text" name="note" value="${editing?.note || ""}"/></div>
        <button class="btn block" type="submit">${editing ? "সংরক্ষণ করুন" : "ট্রান্সফার করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="deleteTrBtn">মুছে ফেলুন</button>` : ""}
      </form>`;
    this.openSheet(html);
    document.getElementById("trForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const from = fd.get("from_account_id"), to = fd.get("to_account_id");
      if (from === to) { this.toast("একই হিসাবে ট্রান্সফার করা যাবে না"); return; }
      const rec = {
        id: editing?.id,
        workspace_id: this.state.activeWorkspaceId,
        from_account_id: from,
        to_account_id: to,
        amount: Engine.toPaisa(fd.get("amount")),
        date: fd.get("date"),
        note: fd.get("note")?.trim() || "",
      };
      await Repo.transfers.put(rec);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("ট্রান্সফার সম্পন্ন হয়েছে");
    });
    const delBtn = document.getElementById("deleteTrBtn");
    if (delBtn) delBtn.addEventListener("click", async () => {
      await Repo.transfers.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("ট্রান্সফার মুছে ফেলা হয়েছে");
    });
  },

  // ---- Account ----
  openAccountSheet(editId) {
    const editing = editId ? this.state.accounts.find((a) => a.id === editId) : null;
    const html = `
      <div class="sheet-handle"></div>
      <h2>${editing ? "হিসাব সম্পাদনা" : "নতুন হিসাব"}</h2>
      <form id="accForm">
        <div class="field"><label>নাম</label><input required type="text" name="name" value="${editing?.name || ""}" placeholder="যেমন: bKash, ডাচ-বাংলা ব্যাংক"/></div>
        <div class="field"><label>ধরন</label>
          <select name="type">
            <option value="cash" ${editing?.type === "cash" ? "selected" : ""}>💵 নগদ</option>
            <option value="bank" ${editing?.type === "bank" ? "selected" : ""}>🏦 ব্যাংক</option>
            <option value="mfs" ${editing?.type === "mfs" ? "selected" : ""}>📱 মোবাইল ব্যাংকিং (bKash/Nagad/Rocket)</option>
            <option value="card" ${editing?.type === "card" ? "selected" : ""}>💳 কার্ড</option>
            <option value="savings" ${editing?.type === "savings" ? "selected" : ""}>🐖 সঞ্চয়</option>
            <option value="custom" ${editing?.type === "custom" ? "selected" : ""}>🗂️ কাস্টম</option>
          </select></div>
        <div class="field"><label>শুরুর ব্যালেন্স (৳)</label>
          <input type="number" step="0.01" name="opening_balance" value="${editing ? Engine.toTaka(editing.opening_balance) : "0"}" ${editing ? "disabled" : ""}/></div>
        <button class="btn block" type="submit">${editing ? "সংরক্ষণ করুন" : "হিসাব যোগ করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="deleteAccBtn">হিসাব মুছুন</button>` : ""}
      </form>`;
    this.openSheet(html);
    document.getElementById("accForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const rec = {
        id: editing?.id,
        workspace_id: this.state.activeWorkspaceId,
        name: fd.get("name").trim(),
        type: fd.get("type"),
        opening_balance: editing ? editing.opening_balance : Engine.toPaisa(fd.get("opening_balance")),
      };
      await Repo.accounts.put(rec);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("সংরক্ষণ হয়েছে");
    });
    const delBtn = document.getElementById("deleteAccBtn");
    if (delBtn) delBtn.addEventListener("click", async () => {
      const inUse = this.state.transactions.some((t) => t.account_id === editing.id) ||
        this.state.transfers.some((t) => t.from_account_id === editing.id || t.to_account_id === editing.id);
      if (inUse) { this.toast("এই হিসাবে লেনদেন আছে, মুছে ফেলা যাবে না"); return; }
      await Repo.accounts.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("হিসাব মুছে ফেলা হয়েছে");
    });
  },

  // ---- Account Statement (#18): opening balance, income, expense, transfer, closing balance, full history ----
  openStatementSheet(accountId) {
    const acc = this.state.accounts.find((a) => a.id === accountId);
    if (!acc) return;
    const txs = this.state.transactions.filter((t) => t.account_id === accountId);
    const trs = this.state.transfers.filter((t) => t.from_account_id === accountId || t.to_account_id === accountId);
    const income = Engine.sum(txs.filter((t) => t.type === "income").map((t) => t.amount));
    const expense = Engine.sum(txs.filter((t) => t.type === "expense").map((t) => t.amount));
    const transferOut = Engine.sum(trs.filter((t) => t.from_account_id === accountId).map((t) => t.amount));
    const transferIn = Engine.sum(trs.filter((t) => t.to_account_id === accountId).map((t) => t.amount));
    const closing = Engine.accountBalance(acc, this.state.transactions, this.state.transfers);

    const rows = [...txs.map((t) => ({ ...t, _kind: "tx" })), ...trs.map((t) => ({ ...t, _kind: "transfer", type: "transfer" }))]
      .sort((a, b) => b.date.localeCompare(a.date) || b.created_at - a.created_at);

    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>${acc.name} — স্টেটমেন্ট</h2>
      <div class="card" style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;"><span style="color:var(--text-dim);font-size:13px;">শুরুর ব্যালেন্স</span><span class="amount">${Engine.format(acc.opening_balance)}</span></div>
        <div style="display:flex;justify-content:space-between;"><span style="color:var(--text-dim);font-size:13px;">মোট আয়</span><span class="amount in">+${Engine.format(income, { hideSign: true })}</span></div>
        <div style="display:flex;justify-content:space-between;"><span style="color:var(--text-dim);font-size:13px;">মোট খরচ</span><span class="amount out">-${Engine.format(expense, { hideSign: true })}</span></div>
        <div style="display:flex;justify-content:space-between;"><span style="color:var(--text-dim);font-size:13px;">ট্রান্সফার (নীট)</span><span class="amount neutral">${Engine.format(transferIn - transferOut)}</span></div>
        <div style="display:flex;justify-content:space-between;border-top:1px dashed var(--line);padding-top:8px;"><span style="font-weight:700;">বর্তমান ব্যালেন্স</span><span class="amount" style="font-weight:700;">${Engine.format(closing)}</span></div>
      </div>
      <div class="section-title" style="margin:0 0 8px;">লেনদেন ইতিহাস</div>
      ${rows.length ? `<div class="ledger">${rows.map((r) => r._kind === "tx" ? this.txRowHTML(r) : this.transferRowHTML(r)).join("")}</div>` : this.emptyState("📭", "এই হিসাবে কোনো লেনদেন নেই", "")}
    `);
    // Reuse the sheet's own open handlers for tapping into a transaction/transfer from the statement.
    document.querySelectorAll("[data-open-tx]").forEach((el) => el.addEventListener("click", () => this.openTxSheet(null, el.dataset.openTx)));
    document.querySelectorAll("[data-open-transfer]").forEach((el) => el.addEventListener("click", () => this.openTransferSheet(el.dataset.openTransfer)));
  },

  // ---- Category manage ----
  openCategorySheet(editingId) {
    const cats = [...this.state.categories].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.created_at - b.created_at);
    const editing = editingId ? cats.find((c) => c.id === editingId) : null;
    const html = `
      <div class="sheet-handle"></div>
      <h2>বিভাগ পরিচালনা</h2>
      <form id="catForm" style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;">
        <input type="text" name="icon" value="${editing?.icon || "🔘"}" maxlength="2" style="width:52px;padding:11px;border:1px solid var(--line);border-radius:11px;background:var(--bg);text-align:center;"/>
        <input type="text" name="name" value="${editing?.name || ""}" placeholder="বিভাগের নাম" required style="flex:1;min-width:100px;padding:11px;border:1px solid var(--line);border-radius:11px;background:var(--bg);"/>
        <select name="type" style="padding:11px;border:1px solid var(--line);border-radius:11px;background:var(--bg);">
          <option value="expense" ${(editing?.type || "expense") === "expense" ? "selected" : ""}>খরচ</option>
          <option value="income" ${editing?.type === "income" ? "selected" : ""}>আয়</option>
        </select>
        <button class="btn sm ${editing ? "gold" : ""}" type="submit">${editing ? "আপডেট" : "যোগ"}</button>
        ${editing ? `<button class="btn sm outline" type="button" id="cancelEditCatBtn">বাতিল</button>` : ""}
      </form>
      <div class="ledger">
        ${cats.map((c, i) => `
          <div class="ledger-row">
            <div class="icon">${c.icon}</div>
            <div class="meta"><div class="title">${c.name}</div><div class="subtitle">${c.type === "income" ? "আয়" : "খরচ"}</div></div>
            <div style="display:flex;gap:4px;">
              <button class="btn sm outline" data-move-cat="${c.id}" data-dir="up" ${i === 0 ? "disabled" : ""} style="padding:6px 9px;">↑</button>
              <button class="btn sm outline" data-move-cat="${c.id}" data-dir="down" ${i === cats.length - 1 ? "disabled" : ""} style="padding:6px 9px;">↓</button>
              <button class="btn sm outline" data-edit-cat="${c.id}" style="padding:6px 9px;">✎</button>
              <button class="btn danger sm" data-del-cat="${c.id}" style="padding:6px 9px;">✕</button>
            </div>
          </div>`).join("")}
      </div>`;
    this.openSheet(html);
    document.getElementById("catForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.categories.put({
        id: editing?.id,
        workspace_id: this.state.activeWorkspaceId,
        name: fd.get("name").trim(),
        type: fd.get("type"),
        icon: (fd.get("icon") || "🔘").trim() || "🔘",
        sort_order: editing ? editing.sort_order : cats.length,
      });
      await this.enterActiveWorkspace();
      this.openCategorySheet();
    });
    const cancelBtn = document.getElementById("cancelEditCatBtn");
    if (cancelBtn) cancelBtn.addEventListener("click", () => this.openCategorySheet());
    document.querySelectorAll("[data-edit-cat]").forEach((btn) =>
      btn.addEventListener("click", () => this.openCategorySheet(btn.dataset.editCat))
    );
    document.querySelectorAll("[data-move-cat]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const id = btn.dataset.moveCat;
        const dir = btn.dataset.dir;
        const idx = cats.findIndex((c) => c.id === id);
        const swapIdx = dir === "up" ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= cats.length) return;
        const a = cats[idx], b = cats[swapIdx];
        const aOrder = a.sort_order ?? idx, bOrder = b.sort_order ?? swapIdx;
        await Repo.categories.put({ ...a, sort_order: bOrder });
        await Repo.categories.put({ ...b, sort_order: aOrder });
        await this.enterActiveWorkspace();
        this.openCategorySheet();
      })
    );
    document.querySelectorAll("[data-del-cat]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const id = btn.dataset.delCat;
        const inUse = this.state.transactions.some((t) => t.category_id === id);
        if (inUse) { this.toast("এই বিভাগ ব্যবহৃত হচ্ছে"); return; }
        await Repo.categories.remove(id);
        await this.enterActiveWorkspace();
        this.openCategorySheet();
      })
    );
  },

  // ---- Tags (#46) — workspace-scoped, same isolation guarantee as every other entity ----
  openTagsSheet(editingId) {
    const tags = [...this.state.tags].sort((a, b) => a.name.localeCompare(b.name));
    const editing = editingId ? tags.find((t) => t.id === editingId) : null;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>ট্যাগ পরিচালনা</h2>
      <form id="tagForm" style="display:flex;gap:8px;margin-bottom:14px;">
        <input type="text" name="name" value="${editing ? this.escape(editing.name) : ""}" placeholder="ট্যাগের নাম" required
          style="flex:1;padding:11px;border:1px solid var(--line);border-radius:11px;background:var(--bg);"/>
        <button class="btn sm ${editing ? "gold" : ""}" type="submit">${editing ? "আপডেট" : "যোগ"}</button>
        ${editing ? `<button class="btn sm outline" type="button" id="cancelEditTagBtn">বাতিল</button>` : ""}
      </form>
      <div class="ledger">
        ${tags.length ? tags.map((t) => `
          <div class="ledger-row">
            <div class="icon">🏷️</div>
            <div class="meta"><div class="title">${this.escape(t.name)}</div><div class="subtitle">${this.state.transactions.filter((tx) => (tx.tag_ids || []).includes(t.id)).length}টি লেনদেনে ব্যবহৃত</div></div>
            <div style="display:flex;gap:4px;">
              <button class="btn sm outline" data-edit-tag="${t.id}" style="padding:6px 9px;">✎</button>
              <button class="btn danger sm" data-del-tag="${t.id}" style="padding:6px 9px;">✕</button>
            </div>
          </div>`).join("") : this.emptyState("🏷️", "কোনো ট্যাগ নেই", "লেনদেন গোষ্ঠীবদ্ধ করতে ট্যাগ তৈরি করুন")}
      </div>`);
    document.getElementById("tagForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const name = fd.get("name").trim();
      if (!name) return;
      await Repo.tags.put({ id: editing?.id, workspace_id: this.state.activeWorkspaceId, name });
      await this.enterActiveWorkspace();
      this.openTagsSheet();
    });
    const cancelBtn = document.getElementById("cancelEditTagBtn");
    if (cancelBtn) cancelBtn.addEventListener("click", () => this.openTagsSheet());
    document.querySelectorAll("[data-edit-tag]").forEach((btn) =>
      btn.addEventListener("click", () => this.openTagsSheet(btn.dataset.editTag))
    );
    document.querySelectorAll("[data-del-tag]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const id = btn.dataset.delTag;
        await Repo.tags.remove(id);
        // Remove the tag from any transaction that referenced it — don't leave dangling ids.
        const affected = this.state.transactions.filter((t) => (t.tag_ids || []).includes(id));
        for (const t of affected) {
          t.tag_ids = t.tag_ids.filter((tid) => tid !== id);
          await Repo.transactions.put(t);
        }
        await this.enterActiveWorkspace();
        this.openTagsSheet();
        this.toast("ট্যাগ মুছে ফেলা হয়েছে");
      })
    );
  },

  // ---- Budget ----
  openBudgetSheet(editId) {
    const editing = editId ? this.state.budgets.find((b) => b.id === editId) : null;
    const { start, end } = Engine.monthRange();
    const cats = this.state.categories.filter((c) => c.type === "expense");
    const html = `
      <div class="sheet-handle"></div>
      <h2>${editing ? "বাজেট সম্পাদনা" : "নতুন বাজেট"}</h2>
      <form id="budForm">
        <div class="field"><label>বিভাগ</label>
          <select name="category_id">${cats.map((c) => `<option value="${c.id}" ${editing?.category_id === c.id ? "selected" : ""}>${c.icon} ${c.name}</option>`).join("")}</select></div>
        <div class="field"><label>মাসিক বাজেট (৳)</label>
          <input required type="number" step="0.01" min="1" name="amount" value="${editing ? Engine.toTaka(editing.amount) : ""}"/></div>
        <button class="btn block" type="submit">${editing ? "সংরক্ষণ করুন" : "বাজেট সেট করুন"}</button>
        ${editing ? `<button type="button" class="btn danger block" style="margin-top:10px;" id="deleteBudBtn">মুছুন</button>` : ""}
      </form>`;
    this.openSheet(html);
    document.getElementById("budForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await Repo.budgets.put({
        id: editing?.id,
        workspace_id: this.state.activeWorkspaceId,
        category_id: fd.get("category_id"),
        amount: Engine.toPaisa(fd.get("amount")),
        period_start: start,
        period_end: end,
      });
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
      this.toast("বাজেট সংরক্ষণ হয়েছে");
    });
    const delBtn = document.getElementById("deleteBudBtn");
    if (delBtn) delBtn.addEventListener("click", async () => {
      await Repo.budgets.remove(editing.id);
      await this.enterActiveWorkspace();
      this.closeSheet(); this.render();
    });
  },

  // ---- Workspace create ----
  openWorkspaceSheet() {
    const html = `
      <div class="sheet-handle"></div>
      <h2>নতুন ওয়ার্কস্পেস</h2>
      <form id="wsForm">
        <div class="field"><label>নাম</label><input required type="text" name="name" placeholder="যেমন: আল-ফালাহ মাদ্রাসা"/></div>
        <div class="field"><label>ধরন</label>
          <select name="type">
            ${Object.entries(this.WORKSPACE_TYPES).map(([k, v]) => `<option value="${k}">${v.icon} ${v.label}</option>`).join("")}
          </select></div>
        <button class="btn block" type="submit">তৈরি করুন</button>
      </form>`;
    this.openSheet(html);
    document.getElementById("wsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const ws = await this.createWorkspace(fd.get("name").trim(), fd.get("type"));
      await this.switchWorkspace(ws.id);
      this.closeSheet();
    });
  },

  // ===========================================================
  // PIN LOCK
  // ===========================================================
  async sha256(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  },

  LOCK_METHOD_LABELS: { none: "বন্ধ", pin: "পিন (৪ সংখ্যা)", password: "পাসওয়ার্ড", pattern: "প্যাটার্ন" },

  openLockMethodSheet() {
    const current = this.state.settings.lock_method || "none";
    if (current !== "none") {
      this.openSheet(`
        <div class="sheet-handle"></div>
        <h2>লক পদ্ধতি</h2>
        <p style="font-size:13px;color:var(--text-dim);margin-bottom:14px;">বর্তমান পদ্ধতি: <strong>${this.LOCK_METHOD_LABELS[current]}</strong></p>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <button class="btn outline block" id="changeLockBtn">পদ্ধতি পরিবর্তন করুন</button>
          <button class="btn danger block" id="turnOffLockBtn">লক সম্পূর্ণ বন্ধ করুন</button>
        </div>`);
      document.getElementById("changeLockBtn").addEventListener("click", () => this.openLockMethodChooser());
      document.getElementById("turnOffLockBtn").addEventListener("click", async () => {
        this.state.settings.lock_method = "none";
        this.state.settings.pin_hash = null;
        this.state.settings.password_hash = null;
        this.state.settings.pattern_hash = null;
        // Biometric can't function without an underlying fallback method — disable it too.
        this.state.settings.biometric_enabled = false;
        this.state.settings.biometric_credential_id = null;
        await this.saveSettings();
        this.closeSheet();
        this.render();
        this.toast("লক সম্পূর্ণ বন্ধ হয়েছে");
      });
      return;
    }
    this.openLockMethodChooser();
  },

  openLockMethodChooser() {
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>লক পদ্ধতি নির্বাচন করুন</h2>
      <div style="display:flex;flex-direction:column;gap:10px;">
        <button class="btn gold block" data-choose-method="pin">🔢 পিন (৪ সংখ্যা)</button>
        <button class="btn gold block" data-choose-method="password">🔤 পাসওয়ার্ড</button>
        <button class="btn gold block" data-choose-method="pattern">🔗 প্যাটার্ন</button>
      </div>`);
    document.querySelectorAll("[data-choose-method]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const method = btn.dataset.chooseMethod;
        if (method === "pin") this.openPinSetupFlow();
        else if (method === "password") this.openPasswordSetupFlow();
        else if (method === "pattern") this.openPatternSetupFlow();
      })
    );
  },

  // ===========================================================
  async sha256(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  },

  // ---- PIN setup: enter → confirm (never store the raw PIN, only its hash) ----
  openPinSetupFlow() {
    let stage = "enter";
    let firstPin = "";
    let entered = "";
    const draw = () => `
      <div class="sheet-handle"></div>
      <h2 style="text-align:center;">${stage === "enter" ? "৪ সংখ্যার পিন সেট করুন" : "পিন আবার লিখুন"}</h2>
      <div class="pin-dots">${[0,1,2,3].map((i) => `<span class="${i < entered.length ? "filled" : ""}"></span>`).join("")}</div>
      <div id="pinSetupError" style="color:var(--terracotta);font-size:12.5px;text-align:center;height:16px;margin-bottom:6px;"></div>
      <div class="pin-pad">
        ${[1,2,3,4,5,6,7,8,9].map((n) => `<button data-pin="${n}">${n}</button>`).join("")}
        <div></div><button data-pin="0">0</button><button data-pin="back">⌫</button>
      </div>`;
    this.openSheet(draw());
    const bind = () => {
      document.querySelectorAll("[data-pin]").forEach((btn) =>
        btn.addEventListener("click", async () => {
          const v = btn.dataset.pin;
          if (v === "back") entered = entered.slice(0, -1);
          else if (entered.length < 4) entered += v;
          if (entered.length === 4) {
            if (stage === "enter") {
              firstPin = entered; entered = ""; stage = "confirm";
              document.getElementById("sheetHost").querySelector(".sheet").outerHTML = `<div class="sheet">${draw()}</div>`;
              bind();
              return;
            }
            if (entered !== firstPin) {
              entered = ""; firstPin = ""; stage = "enter";
              document.getElementById("sheetHost").querySelector(".sheet").outerHTML = `<div class="sheet">${draw()}</div>`;
              bind();
              document.getElementById("pinSetupError").textContent = "পিন মিলেনি, আবার চেষ্টা করুন";
              return;
            }
            this.state.settings.pin_hash = await this.sha256(firstPin);
            this.state.settings.lock_method = "pin";
            this.state.settings.failed_attempts = 0;
            this.state.settings.lockout_until = 0;
            await this.saveSettings();
            this.closeSheet();
            this.render();
            this.toast("পিন লক চালু হয়েছে");
            return;
          }
          document.getElementById("sheetHost").querySelector(".sheet").outerHTML = `<div class="sheet">${draw()}</div>`;
          bind();
        })
      );
    };
    bind();
  },

  // ---- Password setup: single form with confirmation field, hashed like PIN ----
  openPasswordSetupFlow() {
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>পাসওয়ার্ড সেট করুন</h2>
      <form id="pwSetupForm">
        <div class="field"><label>নতুন পাসওয়ার্ড (কমপক্ষে ৪ অক্ষর)</label><input required type="password" name="password" minlength="4"/></div>
        <div class="field"><label>পাসওয়ার্ড আবার লিখুন</label><input required type="password" name="confirm" minlength="4"/></div>
        <div id="pwSetupError" style="color:var(--terracotta);font-size:12.5px;margin-bottom:10px;"></div>
        <button class="btn gold block" type="submit">পাসওয়ার্ড লক চালু করুন</button>
      </form>`);
    document.getElementById("pwSetupForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const pw = fd.get("password"), confirm = fd.get("confirm");
      if (pw !== confirm) { document.getElementById("pwSetupError").textContent = "পাসওয়ার্ড মিলেনি"; return; }
      this.state.settings.password_hash = await this.sha256(pw);
      this.state.settings.lock_method = "password";
      this.state.settings.failed_attempts = 0;
      this.state.settings.lockout_until = 0;
      await this.saveSettings();
      this.closeSheet();
      this.render();
      this.toast("পাসওয়ার্ড লক চালু হয়েছে");
    });
  },

  // ---- Pattern drawing engine — shared by setup and unlock. Pointer-based (works for
  // both mouse and touch), draws connecting lines, requires >=4 dots, hashes the sequence
  // (never stores the raw pattern). ----
  setupPatternDrawing(wrapId, lineId, onComplete) {
    const wrap = document.getElementById(wrapId);
    const line = document.getElementById(lineId);
    const dots = [...wrap.querySelectorAll(".pattern-dot")];
    let path = [];
    let drawing = false;

    const dotCenter = (dot) => {
      const r = dot.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      return { x: r.left - wr.left + r.width / 2, y: r.top - wr.top + r.height / 2 };
    };
    const reset = () => {
      path = [];
      dots.forEach((d) => { d.style.background = "var(--bg-elev)"; d.style.borderColor = "var(--line)"; });
      line.setAttribute("points", "");
    };
    const addDot = (dot) => {
      const idx = +dot.dataset.idx;
      if (path.includes(idx)) return;
      path.push(idx);
      dot.style.background = "var(--gold)";
      dot.style.borderColor = "var(--gold)";
      line.setAttribute("points", path.map((i) => { const c = dotCenter(dots[i]); return `${c.x},${c.y}`; }).join(" "));
    };
    const hitTest = (clientX, clientY) => {
      for (const dot of dots) {
        const r = dot.getBoundingClientRect();
        const dist = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2));
        if (dist < 40) return dot;
      }
      return null;
    };
    const onDown = (e) => {
      reset(); drawing = true;
      const hit = hitTest(e.clientX, e.clientY);
      if (hit) addDot(hit);
    };
    const onMove = (e) => {
      if (!drawing) return;
      const hit = hitTest(e.clientX, e.clientY);
      if (hit) addDot(hit);
    };
    const onUp = () => {
      if (!drawing) return;
      drawing = false;
      onComplete(path.length >= 4 ? [...path] : null);
    };
    wrap.addEventListener("pointerdown", onDown);
    wrap.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return { reset, cleanup: () => { wrap.removeEventListener("pointerdown", onDown); wrap.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); } };
  },

  patternGridHTML() {
    return `
      <div class="pattern-wrap" id="patternWrap" style="position:relative;width:240px;height:240px;margin:14px auto;touch-action:none;">
        <svg id="patternSvg" width="240" height="240" style="position:absolute;top:0;left:0;pointer-events:none;">
          <polyline id="patternLine" points="" stroke="var(--gold)" stroke-width="4" fill="none"/>
        </svg>
        ${[0,1,2,3,4,5,6,7,8].map((i) => {
          const row = Math.floor(i / 3), col = i % 3;
          const cx = 40 + col * 80, cy = 40 + row * 80;
          return `<div class="pattern-dot" data-idx="${i}" style="position:absolute;left:${cx - 16}px;top:${cy - 16}px;width:32px;height:32px;border-radius:50%;border:2px solid var(--line);background:var(--bg-elev);transition:background .1s,border-color .1s;"></div>`;
        }).join("")}
      </div>`;
  },

  // ---- Pattern setup: draw → confirm ----
  openPatternSetupFlow() {
    let stage = "draw";
    let firstPattern = null;
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2 style="text-align:center;" id="patternTitle">একটি প্যাটার্ন আঁকুন (কমপক্ষে ৪টি বিন্দু)</h2>
      <div id="patternError" style="color:var(--terracotta);font-size:12.5px;text-align:center;height:16px;margin-bottom:6px;"></div>
      ${this.patternGridHTML()}`);
    const handler = this.setupPatternDrawing("patternWrap", "patternLine", async (path) => {
      if (!path) {
        document.getElementById("patternError").textContent = "কমপক্ষে ৪টি বিন্দু সংযুক্ত করুন";
        setTimeout(() => handler.reset(), 400);
        return;
      }
      if (stage === "draw") {
        firstPattern = path; stage = "confirm";
        document.getElementById("patternTitle").textContent = "প্যাটার্নটি আবার আঁকুন";
        document.getElementById("patternError").textContent = "";
        setTimeout(() => handler.reset(), 400);
        return;
      }
      if (path.join("-") !== firstPattern.join("-")) {
        document.getElementById("patternError").textContent = "প্যাটার্ন মিলেনি, আবার চেষ্টা করুন";
        document.getElementById("patternTitle").textContent = "একটি প্যাটার্ন আঁকুন (কমপক্ষে ৪টি বিন্দু)";
        stage = "draw"; firstPattern = null;
        setTimeout(() => handler.reset(), 400);
        return;
      }
      this.state.settings.pattern_hash = await this.sha256(path.join("-"));
      this.state.settings.lock_method = "pattern";
      this.state.settings.failed_attempts = 0;
      this.state.settings.lockout_until = 0;
      await this.saveSettings();
      handler.cleanup();
      this.closeSheet();
      this.render();
      this.toast("প্যাটার্ন লক চালু হয়েছে");
    });
  },

  // ---- Lock screen dispatcher ----
  renderLock() {
    const method = this.state.settings.lock_method || "pin";
    if (method === "password") this.renderPasswordLock();
    else if (method === "pattern") this.renderPatternLock();
    else this.renderPinLock();
  },

  renderPinLock() {
    document.getElementById("app").innerHTML = "";
    const lock = document.createElement("div");
    lock.className = "lock-screen";
    lock.id = "lockScreen";
    let entered = "";
    let countdownTimer = null;
    const MAX_ATTEMPTS = 5;
    const LOCKOUT_MS = 30000;

    const remainingLockoutMs = () => Math.max(0, (this.state.settings.lockout_until || 0) - Date.now());

    const draw = () => {
      const remaining = remainingLockoutMs();
      const locked = remaining > 0;
      const showBio = this.state.settings.biometric_enabled && !locked;
      return `
      <div style="font-size:38px;margin-bottom:6px;">🔒</div>
      <h2 style="margin-bottom:18px;">হিসাবঘর</h2>
      <div class="pin-dots">${[0,1,2,3].map((i) => `<span class="${i < entered.length ? "filled" : ""}"></span>`).join("")}</div>
      <div id="lockError" style="color:var(--terracotta);font-size:12.5px;height:16px;margin-bottom:6px;">
        ${locked ? `অনেকবার ভুল পিন — ${Math.ceil(remaining / 1000)} সেকেন্ড পর আবার চেষ্টা করুন` : ""}
      </div>
      <div class="pin-pad" style="${locked ? "opacity:.4;pointer-events:none;" : ""}">
        ${[1,2,3,4,5,6,7,8,9].map((n) => `<button data-pin="${n}">${n}</button>`).join("")}
        <div></div><button data-pin="0">0</button><button data-pin="back">⌫</button>
      </div>
      ${showBio ? `<button class="btn gold" id="bioUnlockBtn" style="margin-top:20px;">🔓 ফিঙ্গারপ্রিন্ট/ফেস দিয়ে আনলক করুন</button>` : ""}`;
    };
    lock.innerHTML = draw();
    document.body.appendChild(lock);

    const unlockSuccess = async () => {
      this.state.settings.failed_attempts = 0;
      this.state.settings.lockout_until = 0;
      await this.saveSettings();
      if (countdownTimer) clearInterval(countdownTimer);
      lock.remove();
      this.state.locked = false;
      await this.enterActiveWorkspace();
      this.render();
    };

    if (remainingLockoutMs() > 0) {
      countdownTimer = setInterval(() => {
        if (remainingLockoutMs() <= 0) clearInterval(countdownTimer);
        lock.innerHTML = draw();
        bind();
      }, 1000);
    }

    const bind = () => {
      const bioBtn = document.getElementById("bioUnlockBtn");
      if (bioBtn) bioBtn.addEventListener("click", async () => {
        const ok = await this.authenticateBiometric();
        if (ok) {
          await unlockSuccess();
        } else {
          const errEl = document.getElementById("lockError");
          if (errEl) errEl.textContent = "বায়োমেট্রিক যাচাই ব্যর্থ হয়েছে — পিন দিয়ে চেষ্টা করুন";
        }
      });
      lock.querySelectorAll("[data-pin]").forEach((btn) =>
        btn.addEventListener("click", async () => {
          if (remainingLockoutMs() > 0) return;
          const v = btn.dataset.pin;
          if (v === "back") entered = entered.slice(0, -1);
          else if (entered.length < 4) entered += v;
          if (entered.length === 4) {
            const hash = await this.sha256(entered);
            if (hash === this.state.settings.pin_hash) {
              await unlockSuccess();
              return;
            } else {
              entered = "";
              this.state.settings.failed_attempts = (this.state.settings.failed_attempts || 0) + 1;
              if (this.state.settings.failed_attempts >= MAX_ATTEMPTS) {
                this.state.settings.lockout_until = Date.now() + LOCKOUT_MS;
                this.state.settings.failed_attempts = 0;
                await this.saveSettings();
                lock.innerHTML = draw();
                bind();
                countdownTimer = setInterval(() => {
                  if (remainingLockoutMs() <= 0) clearInterval(countdownTimer);
                  lock.innerHTML = draw();
                  bind();
                }, 1000);
                return;
              }
              await this.saveSettings();
              lock.innerHTML = draw();
              document.getElementById("lockError").textContent = `ভুল পিন, আবার চেষ্টা করুন (${MAX_ATTEMPTS - this.state.settings.failed_attempts}টি সুযোগ বাকি)`;
              bind();
              return;
            }
          }
          lock.innerHTML = draw();
          bind();
        })
      );
    };
    bind();
  },

  renderPasswordLock() {
    document.getElementById("app").innerHTML = "";
    const lock = document.createElement("div");
    lock.className = "lock-screen";
    lock.id = "lockScreen";
    let countdownTimer = null;
    const MAX_ATTEMPTS = 5;
    const LOCKOUT_MS = 30000;
    const remainingLockoutMs = () => Math.max(0, (this.state.settings.lockout_until || 0) - Date.now());

    const draw = () => {
      const remaining = remainingLockoutMs();
      const locked = remaining > 0;
      const showBio = this.state.settings.biometric_enabled && !locked;
      return `
      <div style="font-size:38px;margin-bottom:6px;">🔒</div>
      <h2 style="margin-bottom:18px;">হিসাবঘর</h2>
      <form id="pwUnlockForm" style="width:260px;">
        <input type="password" name="password" placeholder="পাসওয়ার্ড দিন" style="width:100%;box-sizing:border-box;padding:12px;border:1px solid var(--line);border-radius:11px;background:var(--bg-elev);text-align:center;font-size:16px;margin-bottom:10px;" ${locked ? "disabled" : ""}/>
        <div id="lockError" style="color:var(--terracotta);font-size:12.5px;text-align:center;height:16px;margin-bottom:10px;">
          ${locked ? `অনেকবার ভুল পাসওয়ার্ড — ${Math.ceil(remaining / 1000)} সেকেন্ড পর আবার চেষ্টা করুন` : ""}
        </div>
        <button class="btn gold block" type="submit" ${locked ? "disabled" : ""}>আনলক করুন</button>
      </form>
      ${showBio ? `<button class="btn outline block" id="bioUnlockBtn" style="margin-top:14px;width:260px;">🔓 ফিঙ্গারপ্রিন্ট/ফেস দিয়ে আনলক করুন</button>` : ""}`;
    };
    lock.innerHTML = draw();
    document.body.appendChild(lock);

    const unlockSuccess = async () => {
      this.state.settings.failed_attempts = 0;
      this.state.settings.lockout_until = 0;
      await this.saveSettings();
      if (countdownTimer) clearInterval(countdownTimer);
      lock.remove();
      this.state.locked = false;
      await this.enterActiveWorkspace();
      this.render();
    };

    if (remainingLockoutMs() > 0) {
      countdownTimer = setInterval(() => {
        if (remainingLockoutMs() <= 0) clearInterval(countdownTimer);
        lock.innerHTML = draw();
        bind();
      }, 1000);
    }

    const bind = () => {
      const bioBtn = document.getElementById("bioUnlockBtn");
      if (bioBtn) bioBtn.addEventListener("click", async () => {
        const ok = await this.authenticateBiometric();
        if (ok) await unlockSuccess();
        else { const e = document.getElementById("lockError"); if (e) e.textContent = "বায়োমেট্রিক যাচাই ব্যর্থ হয়েছে — পাসওয়ার্ড দিয়ে চেষ্টা করুন"; }
      });
      const form = document.getElementById("pwUnlockForm");
      if (form) form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (remainingLockoutMs() > 0) return;
        const pw = new FormData(e.target).get("password");
        const hash = await this.sha256(pw);
        if (hash === this.state.settings.password_hash) {
          await unlockSuccess();
        } else {
          this.state.settings.failed_attempts = (this.state.settings.failed_attempts || 0) + 1;
          if (this.state.settings.failed_attempts >= MAX_ATTEMPTS) {
            this.state.settings.lockout_until = Date.now() + LOCKOUT_MS;
            this.state.settings.failed_attempts = 0;
            await this.saveSettings();
            lock.innerHTML = draw();
            bind();
            countdownTimer = setInterval(() => {
              if (remainingLockoutMs() <= 0) clearInterval(countdownTimer);
              lock.innerHTML = draw();
              bind();
            }, 1000);
            return;
          }
          await this.saveSettings();
          lock.innerHTML = draw();
          bind();
          document.getElementById("lockError").textContent = `ভুল পাসওয়ার্ড, আবার চেষ্টা করুন (${MAX_ATTEMPTS - this.state.settings.failed_attempts}টি সুযোগ বাকি)`;
        }
      });
    };
    bind();
  },

  renderPatternLock() {
    document.getElementById("app").innerHTML = "";
    const lock = document.createElement("div");
    lock.className = "lock-screen";
    lock.id = "lockScreen";
    let countdownTimer = null;
    let patternHandler = null;
    const MAX_ATTEMPTS = 5;
    const LOCKOUT_MS = 30000;
    const remainingLockoutMs = () => Math.max(0, (this.state.settings.lockout_until || 0) - Date.now());

    const draw = () => {
      const remaining = remainingLockoutMs();
      const locked = remaining > 0;
      const showBio = this.state.settings.biometric_enabled && !locked;
      return `
      <div style="font-size:38px;margin-bottom:6px;">🔒</div>
      <h2 style="margin-bottom:8px;">হিসাবঘর</h2>
      <div id="lockError" style="color:var(--terracotta);font-size:12.5px;text-align:center;height:16px;margin-bottom:6px;">
        ${locked ? `অনেকবার ভুল প্যাটার্ন — ${Math.ceil(remaining / 1000)} সেকেন্ড পর আবার চেষ্টা করুন` : "আপনার প্যাটার্ন আঁকুন"}
      </div>
      <div style="${locked ? "opacity:.4;pointer-events:none;" : ""}">${this.patternGridHTML()}</div>
      ${showBio ? `<button class="btn outline block" id="bioUnlockBtn" style="margin-top:6px;width:240px;">🔓 ফিঙ্গারপ্রিন্ট/ফেস দিয়ে আনলক করুন</button>` : ""}`;
    };
    lock.innerHTML = draw();
    document.body.appendChild(lock);

    const unlockSuccess = async () => {
      this.state.settings.failed_attempts = 0;
      this.state.settings.lockout_until = 0;
      await this.saveSettings();
      if (countdownTimer) clearInterval(countdownTimer);
      if (patternHandler) patternHandler.cleanup();
      lock.remove();
      this.state.locked = false;
      await this.enterActiveWorkspace();
      this.render();
    };

    const bind = () => {
      const bioBtn = document.getElementById("bioUnlockBtn");
      if (bioBtn) bioBtn.addEventListener("click", async () => {
        const ok = await this.authenticateBiometric();
        if (ok) await unlockSuccess();
        else { const e = document.getElementById("lockError"); if (e) e.textContent = "বায়োমেট্রিক যাচাই ব্যর্থ হয়েছে — প্যাটার্ন দিয়ে চেষ্টা করুন"; }
      });
      if (remainingLockoutMs() > 0) return;
      patternHandler = this.setupPatternDrawing("patternWrap", "patternLine", async (path) => {
        if (!path) { patternHandler.reset(); return; }
        const hash = await this.sha256(path.join("-"));
        if (hash === this.state.settings.pattern_hash) {
          await unlockSuccess();
        } else {
          patternHandler.reset();
          this.state.settings.failed_attempts = (this.state.settings.failed_attempts || 0) + 1;
          if (this.state.settings.failed_attempts >= MAX_ATTEMPTS) {
            this.state.settings.lockout_until = Date.now() + LOCKOUT_MS;
            this.state.settings.failed_attempts = 0;
            await this.saveSettings();
            lock.innerHTML = draw();
            bind();
            countdownTimer = setInterval(() => {
              if (remainingLockoutMs() <= 0) clearInterval(countdownTimer);
              lock.innerHTML = draw();
              bind();
            }, 1000);
            return;
          }
          await this.saveSettings();
          document.getElementById("lockError").textContent = `ভুল প্যাটার্ন, আবার চেষ্টা করুন (${MAX_ATTEMPTS - this.state.settings.failed_attempts}টি সুযোগ বাকি)`;
        }
      });
    };
    if (remainingLockoutMs() > 0) {
      countdownTimer = setInterval(() => {
        const done = remainingLockoutMs() <= 0;
        if (done) clearInterval(countdownTimer);
        lock.innerHTML = draw();
        bind();
      }, 1000);
    }
    bind();
  },

  // ===========================================================
  // EXPORT / IMPORT
  // ===========================================================
  downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  },

  async exportJSON() {
    const dump = await Repo.exportAll();
    this.downloadFile(`hishabghor-backup-${Engine.iso(new Date())}.json`, JSON.stringify(dump, null, 2), "application/json");
    this.toast("ব্যাকআপ ডাউনলোড হয়েছে");
  },

  // ---- Encrypted backup: AES-GCM, key derived from a user password via PBKDF2 ----
  async deriveKey(password, saltBytes) {
    const keyMaterial = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: saltBytes, iterations: 150000, hash: "SHA-256" },
      keyMaterial, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
    );
  },
  bufToB64(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))); },
  b64ToBuf(b64) { return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); },

  openEncryptedExportSheet() {
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>🔒 এনক্রিপ্টেড ব্যাকআপ</h2>
      <p style="font-size:12.5px;color:var(--text-dim);margin-bottom:14px;">এই পাসওয়ার্ড ছাড়া ব্যাকআপ ফাইলটি পুনরুদ্ধার করা যাবে না — ভালোভাবে মনে রাখুন।</p>
      <form id="encExportForm">
        <div class="field"><label>পাসওয়ার্ড দিন</label><input required type="password" name="password" minlength="4"/></div>
        <button class="btn gold block" type="submit">ব্যাকআপ ডাউনলোড করুন</button>
      </form>`);
    document.getElementById("encExportForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const password = new FormData(e.target).get("password");
      const dump = await Repo.exportAll();
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const key = await this.deriveKey(password, salt);
      const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(dump)));
      const payload = { app: "hishabghor", enc: "AES-GCM", salt: this.bufToB64(salt), iv: this.bufToB64(iv), data: this.bufToB64(cipher) };
      this.downloadFile(`hishabghor-backup-${Engine.iso(new Date())}.habackup`, JSON.stringify(payload), "application/octet-stream");
      this.closeSheet();
      this.toast("এনক্রিপ্টেড ব্যাকআপ ডাউনলোড হয়েছে");
    });
  },

  exportCSV() {
    const rows = [["date", "type", "category", "account", "amount_taka", "note"]];
    for (const t of this.state.transactions) {
      rows.push([t.date, t.type, this.categoryById(t.category_id)?.name || "", this.accountById(t.account_id)?.name || "", Engine.toTaka(t.amount), t.note || ""]);
    }
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    this.downloadFile(`hishabghor-transactions-${Engine.iso(new Date())}.csv`, csv, "text/csv");
    this.toast("CSV ডাউনলোড হয়েছে");
  },

  async handleImportFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed.enc === "AES-GCM") {
        this.openDecryptImportSheet(parsed);
      } else {
        await Repo.importAll(parsed, "merge");
        await this.loadWorkspaces();
        await this.enterActiveWorkspace();
        this.render();
        this.toast("ব্যাকআপ পুনরুদ্ধার সম্পন্ন হয়েছে");
      }
    } catch (err) {
      this.toast("ব্যাকআপ ফাইল পড়া যায়নি");
    }
  },

  openDecryptImportSheet(payload) {
    this.openSheet(`
      <div class="sheet-handle"></div>
      <h2>🔒 এনক্রিপ্টেড ব্যাকআপ পুনরুদ্ধার</h2>
      <form id="decImportForm">
        <div class="field"><label>পাসওয়ার্ড দিন</label><input required type="password" name="password"/></div>
        <button class="btn gold block" type="submit">পুনরুদ্ধার করুন</button>
      </form>`);
    document.getElementById("decImportForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const password = new FormData(e.target).get("password");
      try {
        const salt = this.b64ToBuf(payload.salt);
        const iv = this.b64ToBuf(payload.iv);
        const data = this.b64ToBuf(payload.data);
        const key = await this.deriveKey(password, salt);
        const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
        const dump = JSON.parse(new TextDecoder().decode(plainBuf));
        await Repo.importAll(dump, "merge");
        await this.loadWorkspaces();
        await this.enterActiveWorkspace();
        this.closeSheet(); this.render();
        this.toast("ব্যাকআপ পুনরুদ্ধার সম্পন্ন হয়েছে");
      } catch (err) {
        this.toast("ভুল পাসওয়ার্ড বা ফাইল ক্ষতিগ্রস্ত");
      }
    });
  },

  async registerSW() {
    if ("serviceWorker" in navigator) {
      try { await navigator.serviceWorker.register("./sw.js"); } catch (e) { /* offline dev, ignore */ }
    }
  },
};

window.addEventListener("DOMContentLoaded", () => App.init());
