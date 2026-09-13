/* ============================================================
   হিসাবঘর — Finance Engine
   RULE: No component/UI file may add, subtract, multiply or
   divide money values itself. Every calculation routes through
   here. All amounts are stored/passed as INTEGER PAISA
   (1 Taka = 100 paisa) to avoid floating point drift.
   ============================================================ */
const Engine = {
  // Mutable display currency symbol — set by App from the user's profile.
  // Formatting logic itself stays centralized here; App never formats money directly.
  currencySymbol: "৳",
  CURRENCY_SYMBOLS: { BDT: "৳", USD: "$", EUR: "€", GBP: "£", INR: "₹" },

  // ---- Unit conversion (only place that knows about "100") ----
  toPaisa(taka) {
    // Accepts a decimal string/number typed by the user, returns integer paisa.
    const n = Math.round(parseFloat(taka || 0) * 100);
    return Number.isFinite(n) ? n : 0;
  },
  toTaka(paisa) {
    return (paisa || 0) / 100;
  },
  format(paisa, { hideSign = false, currency = Engine.currencySymbol } = {}) {
    const neg = paisa < 0 && !hideSign;
    const abs = Math.abs(paisa || 0);
    const taka = Math.floor(abs / 100);
    const paise = abs % 100;
    const withCommas = Engine._groupIndian(taka);
    const str = `${currency}${withCommas}${paise ? "." + String(paise).padStart(2, "0") : ""}`;
    return neg ? "-" + str : str;
  },
  _groupIndian(n) {
    n = String(n);
    if (n.length <= 3) return n;
    const last3 = n.slice(-3);
    const rest = n.slice(0, -3);
    return rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3;
  },

  // ---- Core arithmetic (integer-safe) ----
  sum(paisaArr) {
    return paisaArr.reduce((a, b) => a + (b || 0), 0);
  },

  // ---- Account balance = opening_balance + sum(transactions) + sum(transfers in/out) ----
  accountBalance(account, transactions, transfers) {
    let bal = account.opening_balance || 0;
    for (const t of transactions) {
      if (t.account_id !== account.id) continue;
      bal += t.type === "income" ? t.amount : -t.amount;
    }
    for (const tr of transfers) {
      if (tr.from_account_id === account.id) bal -= tr.amount;
      if (tr.to_account_id === account.id) bal += tr.amount;
    }
    return bal;
  },

  workspaceTotalBalance(accounts, transactions, transfers) {
    return Engine.sum(accounts.map((a) => Engine.accountBalance(a, transactions, transfers)));
  },

  periodTotals(transactions, fromISO, toISO) {
    let income = 0, expense = 0;
    for (const t of transactions) {
      if (t.date < fromISO || t.date > toISO) continue;
      if (t.type === "income") income += t.amount;
      else if (t.type === "expense") expense += t.amount;
    }
    return { income, expense, net: income - expense };
  },

  categoryBreakdown(transactions, fromISO, toISO, type = "expense") {
    const map = new Map();
    for (const t of transactions) {
      if (t.type !== type) continue;
      if (t.date < fromISO || t.date > toISO) continue;
      map.set(t.category_id, (map.get(t.category_id) || 0) + t.amount);
    }
    return [...map.entries()].map(([category_id, amount]) => ({ category_id, amount }))
      .sort((a, b) => b.amount - a.amount);
  },

  budgetProgress(budget, transactions) {
    const spent = Engine.sum(
      transactions
        .filter((t) => t.type === "expense" && t.category_id === budget.category_id &&
          t.date >= budget.period_start && t.date <= budget.period_end)
        .map((t) => t.amount)
    );
    const pct = budget.amount > 0 ? Math.min(999, Math.round((spent / budget.amount) * 100)) : 0;
    return { spent, remaining: budget.amount - spent, pct, over: spent > budget.amount };
  },

  // ---- Transfers never count as income/expense — enforced here, not by convention ----
  isMoneyMovementNeutral(transfer) {
    return typeof transfer.from_account_id === "string" && typeof transfer.to_account_id === "string";
  },

  // ---- Simple shop math (kept minimal on purpose — extension point) ----
  cogs(items) {
    // items: [{ qty, unit_cost_paisa }]
    return Engine.sum(items.map((i) => Math.round(i.qty * i.unit_cost_paisa)));
  },
  netProfit(salesPaisa, cogsPaisa, expensesPaisa) {
    return salesPaisa - cogsPaisa - expensesPaisa;
  },

  // ---- Savings goal (#34) ----
  savingsGoalProgress(goal) {
    const pct = goal.target > 0 ? Math.min(100, Math.round((goal.saved / goal.target) * 100)) : 0;
    const remaining = Math.max(0, goal.target - goal.saved);
    const daysLeft = goal.deadline ? Math.ceil((new Date(goal.deadline) - new Date()) / 86400000) : null;
    return { pct, remaining, daysLeft, overdue: daysLeft !== null && daysLeft < 0 && remaining > 0, achieved: goal.saved >= goal.target };
  },

  // ---- Debt (#35): receivable = others owe user, payable = user owes others ----
  debtRemaining(debt) {
    return debt.amount - (debt.paid || 0);
  },
  debtStatus(debt) {
    const remaining = Engine.debtRemaining(debt);
    if (remaining <= 0) return "paid";
    if (debt.due_date && debt.due_date < Engine.iso(new Date())) return "overdue";
    return "due";
  },

  // ---- Daily expense comparison (#23) ----
  dailyComparison(transactions, dateISO) {
    const yest = new Date(dateISO + "T00:00:00");
    yest.setDate(yest.getDate() - 1);
    const yestISO = Engine.iso(yest);
    const today = Engine.sum(transactions.filter((t) => t.type === "expense" && t.date === dateISO).map((t) => t.amount));
    const yesterday = Engine.sum(transactions.filter((t) => t.type === "expense" && t.date === yestISO).map((t) => t.amount));
    const diff = today - yesterday;
    const pct = yesterday > 0 ? Math.round((diff / yesterday) * 100) : null; // null = "no previous data", never divide by zero
    return { today, yesterday, diff, pct };
  },

  // ---- Weekly / Yearly reports (#24, #26) ----
  weekRange(dateObj = new Date()) {
    const d = new Date(dateObj);
    d.setDate(d.getDate() - 6);
    return { start: Engine.iso(d), end: Engine.iso(dateObj) };
  },
  weeklyReport(transactions, dateObj = new Date()) {
    const { start, end } = Engine.weekRange(dateObj);
    const { income, expense } = Engine.periodTotals(transactions, start, end);
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(dateObj); d.setDate(d.getDate() - i);
      const iso = Engine.iso(d);
      const dayExpense = Engine.sum(transactions.filter((t) => t.type === "expense" && t.date === iso).map((t) => t.amount));
      const dayIncome = Engine.sum(transactions.filter((t) => t.type === "income" && t.date === iso).map((t) => t.amount));
      days.push({ date: iso, income: dayIncome, expense: dayExpense });
    }
    const expenseDays = days.filter((d) => d.expense > 0);
    const highest = days.reduce((max, d) => (d.expense > (max?.expense || 0) ? d : max), null);
    const catBreakdown = Engine.categoryBreakdown(transactions, start, end, "expense");
    return {
      start, end, income, expense, savings: income - expense, days,
      avgExpense: expenseDays.length ? Math.round(Engine.sum(expenseDays.map((d) => d.expense)) / expenseDays.length) : 0,
      highestDay: highest,
      topCategoryId: catBreakdown[0]?.category_id || null,
    };
  },
  yearlyReport(transactions, year) {
    const start = `${year}-01-01`, end = `${year}-12-31`;
    const { income, expense } = Engine.periodTotals(transactions, start, end);
    const months = [];
    for (let m = 0; m < 12; m++) {
      const { start: ms, end: me } = Engine.monthRange(new Date(year, m, 1));
      const t = Engine.periodTotals(transactions, ms, me);
      months.push({ month: m, income: t.income, expense: t.expense });
    }
    const spentMonths = months.filter((m) => m.expense > 0);
    const highest = spentMonths.reduce((max, m) => (m.expense > (max?.expense || 0) ? m : max), null);
    const lowest = spentMonths.reduce((min, m) => (!min || m.expense < min.expense ? m : min), null);
    const catBreakdown = Engine.categoryBreakdown(transactions, start, end, "expense");
    return { year, income, expense, savings: income - expense, months, highestMonth: highest, lowestMonth: lowest, categoryBreakdown: catBreakdown };
  },

  // ---- Funds (madrasa/mosque/school): balance = donations in - expenses tagged to fund ----
  fundBalance(fund, transactions) {
    let bal = 0;
    for (const t of transactions) {
      if (t.fund_id !== fund.id) continue;
      bal += t.type === "income" ? t.amount : -t.amount;
    }
    return bal;
  },

  // ---- Customer/Supplier ledger due = total invoiced - total paid ----
  memberDue(memberId, sales, purchases) {
    let due = 0;
    for (const s of sales) if (s.member_id === memberId) due += (s.total - s.paid);
    for (const p of purchases) if (p.member_id === memberId) due -= (p.total - p.paid);
    return due; // positive = they owe us (customer); negative = we owe them (supplier)
  },

  // ---- Shop stock value at cost ----
  inventoryValue(items) {
    return Engine.sum(items.map((i) => Math.round((i.stock_qty || 0) * (i.cost_price || 0))));
  },

  // ---- Sales/purchase line total ----
  lineTotal(qty, unitPricePaisa) {
    return Math.round((qty || 0) * (unitPricePaisa || 0));
  },

  shopSummary(sales, purchases, expenseTransactions, fromISO, toISO) {
    const inRange = (d) => d >= fromISO && d <= toISO;
    const revenue = Engine.sum(sales.filter((s) => inRange(s.date)).map((s) => s.total));
    const cogs = Engine.sum(sales.filter((s) => inRange(s.date)).map((s) => s.cost_total || 0));
    const purchaseCost = Engine.sum(purchases.filter((p) => inRange(p.date)).map((p) => p.total));
    const opEx = Engine.sum(expenseTransactions.filter((t) => inRange(t.date)).map((t) => t.amount));
    return { revenue, cogs, purchaseCost, opEx, grossProfit: revenue - cogs, netProfit: revenue - cogs - opEx };
  },

  monthRange(dateObj = new Date()) {
    const y = dateObj.getFullYear(), m = dateObj.getMonth();
    const start = new Date(y, m, 1);
    const end = new Date(y, m + 1, 0);
    return { start: Engine.iso(start), end: Engine.iso(end) };
  },
  iso(d) {
    return d.toISOString().slice(0, 10);
  },

  // ---- Recurring transactions (#38): deterministic occurrence dates from a template's
  // start_date up to (and including) uptoISO. Capped at 1000 iterations as a safety guard
  // against bad data. Duplicate protection itself lives in App (checks recurring_id+date
  // against existing transactions before generating), not here — this only computes dates. ----
  recurringOccurrences(template, uptoISO) {
    const results = [];
    if (!template.start_date) return results;
    const upto = new Date(uptoISO + "T00:00:00");
    let cursor = new Date(template.start_date + "T00:00:00");
    const end = template.end_date ? new Date(template.end_date + "T00:00:00") : null;
    let guard = 0;
    while (cursor <= upto && (!end || cursor <= end) && guard < 1000) {
      guard++;
      results.push(Engine.iso(cursor));
      if (template.frequency === "daily") cursor.setDate(cursor.getDate() + 1);
      else if (template.frequency === "weekly") cursor.setDate(cursor.getDate() + 7);
      else if (template.frequency === "monthly") cursor.setMonth(cursor.getMonth() + 1);
      else if (template.frequency === "yearly") cursor.setFullYear(cursor.getFullYear() + 1);
      else cursor.setDate(cursor.getDate() + Math.max(1, template.interval_days || 30)); // custom
    }
    return results;
  },
};

window.Engine = Engine;
