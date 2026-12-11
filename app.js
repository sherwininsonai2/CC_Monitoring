import {
  auth,
  firebaseConfigReady,
  loadCloudState,
  saveCloudState,
  watchUserAccess,
  createManagedUser,
  listManagedUsers,
  setManagedUserEnabled
} from "./firebase.js";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

  const STORAGE_KEY = "ledgerly.credit-monitor.v1";
  const defaultExpenseTypes = () => [
    { id: "expense-type-rent", name: "Rent" },
    { id: "expense-type-grocery", name: "Grocery" },
    { id: "expense-type-rice", name: "Rice" },
    { id: "expense-type-gas", name: "Gas" }
  ];
  const blankFinanceState = () => ({ cards: [], people: [], transactions: [], payments: [], incomes: [], monthlyStatements: [], expenses: [], expenseTypes: [], currency: "PHP" });
  const pageTitles = {
    dashboard: "Overview",
    monthly: "Monthly sheet",
    expenses: "Monthly expenses",
    transactions: "Transactions",
    import: "Import statement",
    payments: "Payments",
    cards: "My cards",
    people: "People & income"
  };
  const temporarilyHiddenPages = new Set(["transactions", "import", "payments"]);
  const salaryCategoryLabels = {
    regular: "Regular salary",
    bonus: "Bonus",
    adjustment: "Adjustment",
    "13th-month": "13th month",
    other: "Other"
  };
  const today = new Date();
  const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  let state = blankFinanceState();
  let activeUser = null;
  let stopAccessWatch = null;
  let isAdmin = false;
  let persistedState = null;
  let saveQueue = Promise.resolve();
  let authMessage = "";
  let authEmail = "";
  let activePage = "dashboard";
  let monthlyCardFilterId = sessionStorage.getItem("ledgerly.monthly-card-filter") || "";
  let monthlySheetViewMode = sessionStorage.getItem("ledgerly.monthly-sheet-view-mode") === "view" ? "view" : "edit";
  let monthlySheetShowSelectedTotal = sessionStorage.getItem("ledgerly.monthly-sheet-show-selected-total") !== "false";
  const storedUtilizationMonth = sessionStorage.getItem("ledgerly.utilization-month") || "";
  let utilizationMonth = /^\d{4}-(?:0[1-9]|1[0-2])$/.test(storedUtilizationMonth) ? storedUtilizationMonth : currentMonth;
  const storedMonthlySheetPayrollCutoff = sessionStorage.getItem("ledgerly.monthly-sheet-payroll-cutoff") || "";
  let monthlySheetPayrollCutoff = ["all", "15", "30"].includes(storedMonthlySheetPayrollCutoff)
    ? storedMonthlySheetPayrollCutoff
    : today.getDate() <= 15 ? "15" : "30";
  const storedMonthlySheetMonths = sessionStorage.getItem("ledgerly.monthly-sheet-months");
  let monthlySheetMonths;
  if (storedMonthlySheetMonths !== null) {
    monthlySheetMonths = [...new Set(storedMonthlySheetMonths.split(",")
      .filter((month) => /^(?:[0-9]|1[01])$/.test(month))
      .map(Number))].sort((a, b) => a - b);
  } else {
    const storedStartMonth = sessionStorage.getItem("ledgerly.monthly-sheet-start-month");
    const storedEndMonth = sessionStorage.getItem("ledgerly.monthly-sheet-end-month");
    let startMonth = Number(storedStartMonth ?? Math.max(0, today.getMonth() - 1));
    let endMonth = Number(storedEndMonth ?? Math.min(11, today.getMonth() + 1));
    if (!Number.isInteger(startMonth) || startMonth < 0 || startMonth > 11) startMonth = 0;
    if (!Number.isInteger(endMonth) || endMonth < 0 || endMonth > 11) endMonth = 11;
    if (startMonth > endMonth) endMonth = startMonth;
    monthlySheetMonths = Array.from({ length: endMonth - startMonth + 1 }, (_, offset) => startMonth + offset);
  }
  if (!monthlySheetMonths.length) monthlySheetMonths = Array.from({ length: 12 }, (_, index) => index);
  let dashboardChartCardFilterId = sessionStorage.getItem("ledgerly.dashboard-chart-card-filter") || "";
  let dashboardChartSortBy = sessionStorage.getItem("ledgerly.dashboard-chart-sort") === "paid" ? "paid" : "due";
  let dashboardLineChartCardFilterId = sessionStorage.getItem("ledgerly.dashboard-line-chart-card-filter") || "";
  let periodMonth = currentMonth;
  let periodMode = "month";
  let reportYear = today.getFullYear();
  const storedPeopleIncomeYear = sessionStorage.getItem("ledgerly.people-income-year");
  let peopleIncomeYear = /^\d{4}$/.test(storedPeopleIncomeYear || "") ? Number(storedPeopleIncomeYear) : today.getFullYear();
  let peopleIncomePersonId = sessionStorage.getItem("ledgerly.people-income-person") || "";
  const storedPeopleIncomeMonths = sessionStorage.getItem("ledgerly.people-income-months");
  let peopleIncomeMonths = storedPeopleIncomeMonths === null
    ? [today.getMonth()]
    : [...new Set(storedPeopleIncomeMonths.split(",")
      .filter((month) => /^(?:[0-9]|1[01])$/.test(month))
      .map(Number))].sort((a, b) => a - b);
  if (!peopleIncomeMonths.length) peopleIncomeMonths = [today.getMonth()];
  let salaryFormPersonId = sessionStorage.getItem("ledgerly.salary-form-person") || "";
  const storedSalaryFormMonth = sessionStorage.getItem("ledgerly.salary-form-month") || "";
  let salaryFormMonth = /^\d{4}-(?:0[1-9]|1[0-2])$/.test(storedSalaryFormMonth) ? storedSalaryFormMonth : currentMonth;
  let salaryImportState = null;
  let expenseImportState = null;
  let expenseReportMonth = String(today.getMonth() + 1).padStart(2, "0");
  let expenseReportYear = today.getFullYear();
  let salaryPeopleExpanded = sessionStorage.getItem("ledgerly.salary-people-expanded") === "true";
  let salaryEntriesExpanded = sessionStorage.getItem("ledgerly.salary-entries-expanded") === "true";
  let reportBasis = "dueDate";
  let transactionSearch = "";
  let importState = { fileName: "", rows: [], error: "", progress: "", busy: false, mode: "spreadsheet", spreadsheetHeaders: [], spreadsheetData: [], spreadsheetMapping: {}, dateOrder: "MDY" };

  function loadLocalState() {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (!stored) return blankFinanceState();
      return normalizeState(JSON.parse(stored));
    } catch (error) {
      console.error("Could not load saved finance data.", error);
      return blankFinanceState();
    }
  }

  function normalizeState(parsed) {
    return {
      cards: Array.isArray(parsed.cards) ? parsed.cards.map((card, index) => {
        const sortNo = Number(card.sortNo);
        const paymentDay = ["15", "30"].includes(String(card.paymentDay)) ? String(card.paymentDay) : "";
        return { ...card, sortNo: Number.isInteger(sortNo) && sortNo >= 1 ? sortNo : index + 1, paymentDay };
      }) : [],
      people: Array.isArray(parsed.people) ? parsed.people : [],
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      payments: Array.isArray(parsed.payments) ? parsed.payments : [],
      incomes: Array.isArray(parsed.incomes) ? parsed.incomes : [],
      monthlyStatements: Array.isArray(parsed.monthlyStatements) ? parsed.monthlyStatements : [],
      expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
      expenseTypes: Array.isArray(parsed.expenseTypes) && parsed.expenseTypes.length
        ? parsed.expenseTypes.map((expenseType) => ({ ...expenseType, name: String(expenseType.name || "").trim() }))
        : defaultExpenseTypes(),
      currency: ["USD", "PHP", "EUR", "GBP", "CAD", "AUD", "INR", "SGD"].includes(parsed.currency) ? parsed.currency : "PHP"
    };
  }

  function saveState() {
    if (!activeUser) {
      toast("Sign in before saving changes.", true);
      return false;
    }
    const uid = activeUser.uid;
    const snapshot = JSON.parse(JSON.stringify(state));
    saveQueue = saveQueue.then(async () => {
      await saveCloudState(uid, snapshot, persistedState || blankFinanceState());
      if (activeUser?.uid === uid) persistedState = snapshot;
    }).catch((error) => {
      console.error("Could not save finance data to Firebase.", error);
      toast("Could not save your changes to the cloud. Check your connection and try again.", true);
    });
    return true;
  }

  function id() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
    })[char]);
  }

  function money(value) {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: state.currency }).format(Number(value) || 0);
  }

  function formatDate(value) {
    if (!value) return "—";
    const parsed = new Date(`${value}T12:00:00`);
    if (Number.isNaN(parsed.getTime())) return "—";
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(parsed);
  }

  function dueDateStatusClass(value, isPaid) {
    if (!value) return "";
    const due = new Date(`${value}T00:00:00`);
    if (Number.isNaN(due.getTime())) return "";
    if (isPaid) return "due-date-paid";
    const currentDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const daysUntilDue = Math.round((due - currentDay) / 86400000);
    if (daysUntilDue < 0) {
      const overdueMonth = new Date(currentDay.getFullYear(), currentDay.getMonth() - 1, 1);
      const lastDayOfOverdueMonth = new Date(overdueMonth.getFullYear(), overdueMonth.getMonth() + 1, 0).getDate();
      const overdueLimit = new Date(overdueMonth.getFullYear(), overdueMonth.getMonth(), Math.min(currentDay.getDate(), lastDayOfOverdueMonth));
      if (due >= overdueLimit) return "due-date-overdue";
      return "";
    }
    if (daysUntilDue <= 3) return "due-date-soon";
    if (daysUntilDue <= 7) return "due-date-upcoming";
    return "";
  }

  function dueDateStatusMessage(status) {
    if (status === "due-date-overdue") return "Red: this due date has passed.";
    if (status === "due-date-soon") return "Orange: due today or within the next 3 days.";
    if (status === "due-date-upcoming") return "Yellow: due in 4–7 days.";
    return "";
  }

  function dueDateInfoIcon(status) {
    const message = dueDateStatusMessage(status);
    return message ? `<span class="due-date-info" role="img" tabindex="0" aria-label="${message}" data-tooltip="${message}">ⓘ</span>` : "";
  }

  function dueDateCell(value, cardId) {
    if (!value) return `<td>—</td>`;
    const status = dueDateStatusClass(value, hasPaymentForDueDate(cardId, value));
    const statusText = status === "due-date-overdue" ? "Overdue" : status === "due-date-soon" ? "Due soon" : status === "due-date-upcoming" ? "Upcoming" : "";
    const label = status === "due-date-paid" ? "Paid" : statusText;
    return `<td class="due-date-cell ${status}"><span>${escapeHtml(formatDate(value))} ${dueDateInfoIcon(status)}</span>${label ? `<small>${label}</small>` : ""}</td>`;
  }

  function monthLabel(value) {
    const date = new Date(`${value}-01T12:00:00`);
    return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(date);
  }

  function monthOptions(selected) {
    const options = [];
    for (let offset = -24; offset <= 12; offset += 1) {
      const date = new Date(today.getFullYear(), today.getMonth() + offset, 1);
      const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      options.push(`<option value="${value}" ${value === selected ? "selected" : ""}>${monthLabel(value)}</option>`);
    }
    if (!options.some((option) => option.includes(`value="${selected}"`))) {
      options.push(`<option value="${escapeHtml(selected)}" selected>${monthLabel(selected)}</option>`);
    }
    return options.join("");
  }

  function selectedTotal(items, dateField, month) {
    return items.reduce((total, item) => String(item[dateField] || "").slice(0, 7) === month ? total + Number(item.amount || 0) : total, 0);
  }

  function selectedYearTotal(items, dateField, year) {
    return items.reduce((total, item) => String(item[dateField] || "").slice(0, 4) === String(year) ? total + Number(item.amount || 0) : total, 0);
  }

  function yearOptions(selected) {
    return Array.from({ length: 9 }, (_, index) => today.getFullYear() - 4 + index)
      .map((year) => `<option value="${year}" ${year === selected ? "selected" : ""}>${year}</option>`).join("");
  }

  function peopleIncomeYearOptions() {
    const years = new Set(Array.from({ length: 9 }, (_, index) => today.getFullYear() - 4 + index));
    state.incomes.forEach((income) => {
      const year = Number(String(income.month || "").slice(0, 4));
      if (Number.isInteger(year) && year > 0) years.add(year);
    });
    years.add(peopleIncomeYear);
    return [...years].sort((a, b) => a - b).map((year) => ({ value: year, label: String(year) }));
  }

  function peopleIncomePersonOptions() {
    return [{ value: "", label: "All people" }, ...state.people
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((person) => ({ value: person.id, label: person.name }))];
  }

  function peopleIncomeMonthFilter() {
    const monthNames = Array.from({ length: 12 }, (_, index) =>
      new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(today.getFullYear(), index, 1)));
    const selectedNames = peopleIncomeMonths.map((month) => monthNames[month]);
    const selectedLabel = selectedNames.length === 12 ? "All months" : selectedNames.join(", ");
    const checkboxes = monthNames.map((name, index) =>
      `<label class="month-filter-option" data-people-month-label="${escapeHtml(name.toLowerCase())}"><input type="checkbox" value="${index}" ${peopleIncomeMonths.includes(index) ? "checked" : ""}><span>${escapeHtml(name)}</span></label>`
    ).join("");
    return `<div class="searchable-filter-control"><span class="month-filter-label">Months</span><details class="month-filter-picker people-income-month-picker"><summary class="month-filter-trigger" title="${escapeHtml(selectedLabel)}" aria-label="Select months, current selection: ${escapeHtml(selectedLabel)}">${escapeHtml(selectedLabel)}</summary><div class="month-filter-menu"><label for="people-income-month-search">Search months</label><input id="people-income-month-search" type="search" placeholder="Type a month name" autocomplete="off"><div class="month-filter-actions"><button class="button small" type="button" data-people-month-action="select-visible">Select visible</button><button class="button small" type="button" data-people-month-action="clear">Clear</button></div><div class="month-filter-options" role="group" aria-label="Select months">${checkboxes}</div><button class="button primary month-filter-apply" type="button" data-people-month-action="apply">Apply</button></div></details></div>`;
  }

  function searchableFilterDropdown(id, label, selectedValue, options) {
    const selectedLabel = options.find((option) => String(option.value) === String(selectedValue))?.label || options[0]?.label || "";
    const optionRows = options.map((option) => {
      const selected = String(option.value) === String(selectedValue);
      return `<button type="button" class="searchable-filter-option" role="option" aria-selected="${selected}" data-searchable-filter-option="${id}" data-filter-value="${escapeHtml(option.value)}" data-filter-label="${escapeHtml(option.label.toLowerCase())}">${escapeHtml(option.label)}</button>`;
    }).join("");
    return `<div class="searchable-filter-control"><span class="month-filter-label">${escapeHtml(label)}</span><details class="month-filter-picker searchable-filter-picker" data-searchable-filter="${id}"><summary class="month-filter-trigger" title="${escapeHtml(selectedLabel)}" aria-label="Select ${escapeHtml(label)}, current selection: ${escapeHtml(selectedLabel)}">${escapeHtml(selectedLabel)}</summary><div class="month-filter-menu"><label for="${id}-search">Search ${escapeHtml(label.toLowerCase())}</label><input id="${id}-search" type="search" placeholder="Type to search" autocomplete="off"><div class="month-filter-options searchable-filter-options" role="listbox" aria-label="${escapeHtml(label)} options">${optionRows}</div></div></details></div>`;
  }

  function cardById(cardId) {
    return state.cards.find((card) => card.id === cardId);
  }

  function orderedCards() {
    return state.cards.slice().sort((a, b) => Number(a.sortNo) - Number(b.sortNo));
  }

  function nextCardSortNo() {
    return state.cards.reduce((max, card) => Math.max(max, Number(card.sortNo) || 0), 0) + 1;
  }

  function displayedMonthlyCards() {
    const cards = orderedCards();
    if (monthlyCardFilterId && !cards.some((card) => card.id === monthlyCardFilterId)) {
      monthlyCardFilterId = "";
      sessionStorage.removeItem("ledgerly.monthly-card-filter");
    }
    return monthlyCardFilterId ? cards.filter((card) => card.id === monthlyCardFilterId) : cards;
  }

  function personById(personId) {
    return state.people.find((person) => person.id === personId);
  }

  function incomeByPersonMonthCutoff(personId, month, cutoff) {
    return state.incomes.filter((income) => income.personId === personId && income.month === month && income.cutoff === cutoff)
      .reduce((sum, income) => sum + Number(income.amount || 0), 0);
  }

  function incomeForMonth(month) {
    return state.incomes.filter((income) => income.month === month)
      .reduce((sum, income) => sum + Number(income.amount || 0), 0);
  }

  function incomeForYear(year) {
    return state.incomes.filter((income) => String(income.month || "").slice(0, 4) === String(year))
      .reduce((sum, income) => sum + Number(income.amount || 0), 0);
  }

  function salaryCategoryLabel(category) {
    return salaryCategoryLabels[category] || salaryCategoryLabels.regular;
  }

  function incomeEntryKey(income) {
    return [income.personId, income.month, income.category || "regular", income.cutoff].join("\u001f");
  }

  function availableIncomeCutoff(personId, month, category, preferredCutoff, excludeId = "") {
    const hasEntry = (cutoff) => state.incomes.some((income) =>
      income.id !== excludeId
      && income.personId === personId
      && income.month === month
      && (income.category || "regular") === category
      && income.cutoff === cutoff);
    if (!hasEntry(preferredCutoff)) return preferredCutoff;
    const alternateCutoff = preferredCutoff === "15" ? "30" : "15";
    return hasEntry(alternateCutoff) ? preferredCutoff : alternateCutoff;
  }

  function monthlyStatementForCard(cardId, month) {
    return state.monthlyStatements.find((statement) => statement.cardId === cardId && statement.month === month) || null;
  }

  function dateToIso(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function statementDateForMonth(card, year, monthIndex) {
    const statementDay = Number(card?.statementDay);
    if (!statementDay) return null;
    const firstDay = new Date(year, monthIndex, 1);
    const lastDay = new Date(firstDay.getFullYear(), firstDay.getMonth() + 1, 0).getDate();
    return new Date(firstDay.getFullYear(), firstDay.getMonth(), Math.min(statementDay, lastDay));
  }

  function dueDateAfterStatement(card, statementDate) {
    const days = Number(card?.dueDaysAfterStatement);
    if (!statementDate || !Number.isFinite(days) || days < 0) return "";
    const dueDate = new Date(statementDate);
    dueDate.setDate(dueDate.getDate() + days);
    return dateToIso(dueDate);
  }

  function dueDateForMonth(card, year, monthIndex) {
    if (card?.dueDaysAfterStatement !== undefined && Number(card.statementDay)) {
      const targetMonth = new Date(year, monthIndex, 1);
      const matches = [];
      for (let offset = -4; offset <= 1; offset += 1) {
        const statementDate = statementDateForMonth(card, targetMonth.getFullYear(), targetMonth.getMonth() + offset);
        const dueDate = dueDateAfterStatement(card, statementDate);
        if (dueDate && dueDate.slice(0, 7) === `${targetMonth.getFullYear()}-${String(targetMonth.getMonth() + 1).padStart(2, "0")}`) {
          matches.push(dueDate);
        }
      }
      if (matches.length) return matches.sort()[0];
    }
    const day = Number(card?.dueDay);
    if (!day) return "";
    const targetMonth = new Date(year, monthIndex, 1);
    const lastDay = new Date(targetMonth.getFullYear(), targetMonth.getMonth() + 1, 0).getDate();
    return dateToIso(new Date(targetMonth.getFullYear(), targetMonth.getMonth(), Math.min(day, lastDay)));
  }

  function nextCardDueDate(card) {
    if (card?.dueDaysAfterStatement !== undefined && Number(card.statementDay)) {
      const now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      const upcoming = [];
      for (let offset = -1; offset <= 3; offset += 1) {
        const statementDate = statementDateForMonth(card, today.getFullYear(), today.getMonth() + offset);
        const dueDate = dueDateAfterStatement(card, statementDate);
        if (dueDate && dueDate >= dateToIso(now)) upcoming.push(dueDate);
      }
      if (upcoming.length) return upcoming.sort()[0];
    }
    const currentMonthDueDate = dueDateForMonth(card, today.getFullYear(), today.getMonth());
    if (currentMonthDueDate && currentMonthDueDate >= dateToIso(today)) return currentMonthDueDate;
    return dueDateForMonth(card, today.getFullYear(), today.getMonth() + 1);
  }

  function estimatedDaysAfterStatement(card) {
    if (card?.dueDaysAfterStatement !== undefined) return Number(card.dueDaysAfterStatement);
    const statementDay = Number(card?.statementDay);
    const dueDay = Number(card?.dueDay);
    if (!statementDay || !dueDay) return "";
    const referenceStatementDate = new Date(2026, 0, Math.min(statementDay, 31));
    const referenceDueDate = new Date(2026, 0, Math.min(dueDay, 31));
    if (referenceDueDate <= referenceStatementDate) referenceDueDate.setMonth(referenceDueDate.getMonth() + 1);
    return Math.round((referenceDueDate - referenceStatementDate) / 86400000);
  }

  function cardDuePreviewText(statementDay, daysAfterStatement) {
    const statementDayNumber = Number(statementDay);
    const offset = Number(daysAfterStatement);
    if (!statementDayNumber || !Number.isFinite(offset) || offset < 0) return "Enter a statement day and days-after value to calculate the due date.";
    const statementDate = statementDateForMonth({ statementDay: statementDayNumber }, today.getFullYear(), today.getMonth());
    const dueDate = dueDateAfterStatement({ dueDaysAfterStatement: offset }, statementDate);
    return `Calculated from this month's statement: ${formatDate(dueDate)}.`;
  }

  function cardMonthData(card, year, monthIndex) {
    const month = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
    const statement = monthlyStatementForCard(card.id, month);
    const legacyDue = selectedTotal(state.transactions.filter((item) => item.cardId === card.id), "dueDate", month);
    const legacyPayment = selectedTotal(state.payments.filter((item) => item.cardId === card.id), "paymentDate", month);
    const dueAmount = statement && Object.prototype.hasOwnProperty.call(statement, "amountDue")
      ? Number(statement.amountDue || 0) : legacyDue;
    const paid = statement && Object.prototype.hasOwnProperty.call(statement, "payment")
      ? Number(statement.payment || 0) : legacyPayment;
    const generatedDate = dueDateForMonth(card, year, monthIndex);
    const dueDate = statement && Object.prototype.hasOwnProperty.call(statement, "dueDate")
      ? statement.dueDate : generatedDate;
    const interest = statement ? Number(statement.interest || 0) : 0;
    const balance = dueAmount - paid;
    return { month, dueDate, dueAmount, paid, interest, balance, stillDue: Math.max(balance, 0) };
  }

  function hasPaymentForDueDate(cardId, dueDate) {
    const card = cardById(cardId);
    if (!card || !dueDate) return false;
    const dueMonth = dueDate.slice(0, 7);
    if (state.monthlyStatements.some((statement) => statement.cardId === cardId &&
      Number(statement.payment) > 0 && (statement.month === dueMonth || statement.dueDate === dueDate))) return true;

    const targetTime = new Date(`${dueDate}T00:00:00`).getTime();
    if (!Number.isFinite(targetTime)) return false;
    return state.payments.some((payment) => {
      if (payment.cardId !== cardId || !(Number(payment.amount) > 0) || !payment.paymentDate) return false;
      const paymentDate = String(payment.paymentDate);
      const paymentTime = new Date(`${paymentDate}T00:00:00`).getTime();
      if (!Number.isFinite(paymentTime)) return false;
      const paymentMonth = new Date(`${paymentDate.slice(0, 7)}-01T00:00:00`);
      let nearestDueDate = "";
      let nearestDistance = Infinity;
      for (let offset = -2; offset <= 2; offset += 1) {
        const monthDate = new Date(paymentMonth.getFullYear(), paymentMonth.getMonth() + offset, 1);
        const candidate = cardMonthData(card, monthDate.getFullYear(), monthDate.getMonth()).dueDate;
        if (!candidate) continue;
        const distance = Math.abs(new Date(`${candidate}T00:00:00`).getTime() - paymentTime);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestDueDate = candidate;
        }
      }
      return nearestDueDate === dueDate && nearestDistance <= 31 * 86400000;
    });
  }

  function cardMonthTotal(field, month) {
    const [year, monthNumber] = month.split("-").map(Number);
    return state.cards.reduce((sum, card) => sum + cardMonthData(card, year, monthNumber - 1)[field], 0);
  }

  function cardYearTotal(field, year) {
    return Array.from({ length: 12 }, (_, index) => cardMonthTotal(field, `${year}-${String(index + 1).padStart(2, "0")}`))
      .reduce((sum, amount) => sum + amount, 0);
  }

  function totalCardBalance() {
    return state.cards.reduce((sum, card) => sum + cardTotals(card).balance, 0);
  }

  function saveMonthlyStatement(cardId, month, field, value) {
    let statement = monthlyStatementForCard(cardId, month);
    if (!statement) {
      statement = { id: id(), cardId, month };
      state.monthlyStatements.push(statement);
    }
    statement[field] = field === "dueDate" ? value : Number(value) || 0;
    if (!saveState()) return false;
    render();
    toast("Monthly card sheet updated.");
    return true;
  }

  function cardTotals(card) {
    const charges = state.transactions.filter((item) => item.cardId === card.id).reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const payments = state.payments.filter((item) => item.cardId === card.id).reduce((sum, item) => sum + Number(item.amount || 0), 0);
    let chargeAdjustment = 0;
    let paymentAdjustment = 0;
    state.monthlyStatements.filter((statement) => statement.cardId === card.id).forEach((statement) => {
      if (Object.prototype.hasOwnProperty.call(statement, "amountDue")) {
        const legacyDue = selectedTotal(state.transactions.filter((item) => item.cardId === card.id), "dueDate", statement.month);
        chargeAdjustment += Number(statement.amountDue || 0) - legacyDue;
      }
      if (Object.prototype.hasOwnProperty.call(statement, "payment")) {
        const legacyPayment = selectedTotal(state.payments.filter((item) => item.cardId === card.id), "paymentDate", statement.month);
        paymentAdjustment += Number(statement.payment || 0) - legacyPayment;
      }
    });
    const adjustedCharges = charges + chargeAdjustment;
    const adjustedPayments = payments + paymentAdjustment;
    return { charges: adjustedCharges, payments: adjustedPayments, balance: adjustedCharges - adjustedPayments };
  }

  function toast(message, error) {
    const root = document.getElementById("toast-root");
    const element = document.createElement("div");
    element.className = `toast${error ? " error" : ""}`;
    element.textContent = message;
    root.appendChild(element);
    window.setTimeout(() => element.remove(), 3000);
  }

  function renderAuthScreen() {
    const root = document.getElementById("auth-view");
    root.innerHTML = `<section class="auth-card">
      <div class="brand auth-brand"><span class="brand-mark">L</span><span>ledgerly<span class="brand-period">.</span></span></div>
      <h1>Sign in</h1>
      <p class="page-subtitle">Sign in with an account created by your administrator.</p>
      ${authMessage ? `<p class="auth-message" role="alert">${escapeHtml(authMessage)}</p>` : ""}
      <form id="sign-in-form">
        <label class="form-field"><span>Email</span><input type="email" name="email" autocomplete="username" value="${escapeHtml(authEmail)}" required></label>
        <label class="form-field"><span>Password</span><span class="password-input-wrap"><input type="password" name="password" autocomplete="current-password" required><button class="password-toggle" type="button" data-password-toggle aria-label="Show password" aria-pressed="false">Show</button></span></label>
        <button class="button primary auth-submit" type="submit" ${firebaseConfigReady ? "" : "disabled"}>Sign in</button>
        <button class="auth-reset" id="password-reset" type="button" ${firebaseConfigReady ? "" : "disabled"}>Forgot password?</button>
      </form>
      <p class="auth-footnote">New accounts are created and activated by an administrator.</p>
    </section>`;
    root.hidden = false;
    document.querySelector(".app-shell").hidden = true;
    bindPasswordToggles(root);
    document.getElementById("sign-in-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      authEmail = form.elements.email.value.trim();
      authMessage = "";
      try {
        await signInWithEmailAndPassword(auth, authEmail, form.elements.password.value);
      } catch (error) {
        console.error("Firebase sign-in failed.", error);
        authMessage = error.code === "auth/unauthorized-domain"
          ? "This site isn't authorized for Firebase sign-in. In Firebase Console → Authentication → Settings → Authorized domains, add 127.0.0.1, then reload this page."
          : error.code === "auth/invalid-credential" || error.code === "auth/user-not-found" || error.code === "auth/wrong-password"
            ? "Email or password is incorrect. Use the password set for this Firebase Authentication account, or select Forgot password?."
            : error.code === "auth/user-disabled" ? "This account is inactive. Contact your administrator."
              : error.code === "auth/invalid-api-key" ? "Firebase rejected the web API key. Check that firebase-config.js matches the sherwin-ai Web app."
                : error.code === "auth/network-request-failed" ? "Firebase couldn't be reached. Check your internet connection and try again."
                  : `Could not sign in (${error.code || "unknown error"}). Check the Firebase configuration and browser console.`;
        renderAuthScreen();
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    });
    document.getElementById("password-reset").addEventListener("click", async () => {
      authEmail = document.querySelector('#sign-in-form [name="email"]').value.trim();
      if (!authEmail) {
        authMessage = "Enter your email address first.";
        renderAuthScreen();
        return;
      }
      try {
        await sendPasswordResetEmail(auth, authEmail);
        authMessage = "If an account exists for that email, a password reset email has been sent.";
      } catch (error) {
        console.error("Firebase password reset failed.", error);
        authMessage = "Could not send a password reset email. Check your Firebase email settings.";
      }
      renderAuthScreen();
    });
  }

  async function handleAuthChange(user) {
    const authRoot = document.getElementById("auth-view");
    if (!user) {
      if (stopAccessWatch) stopAccessWatch();
      stopAccessWatch = null;
      activeUser = null;
      isAdmin = false;
      persistedState = null;
      state = blankFinanceState();
      authEmail = "";
      authMessage = firebaseConfigReady ? "" : "Add your Firebase web app values to firebase-config.js before signing in.";
      document.querySelector(".app-shell").hidden = true;
      document.getElementById("admin-account-button").hidden = true;
      renderAuthScreen();
      return;
    }

    activeUser = user;
    if (stopAccessWatch) stopAccessWatch();
    stopAccessWatch = null;
    authRoot.hidden = true;
    document.querySelector(".app-shell").hidden = false;
    document.getElementById("account-email").textContent = user.email || "";
    try {
      const token = await user.getIdTokenResult(true);
      isAdmin = token.claims.admin === true;
      const cloudResult = await loadCloudState(user.uid);
      if (activeUser?.uid !== user.uid) return;
      state = normalizeState(cloudResult.state);
      persistedState = JSON.parse(JSON.stringify(state));
      persistedState.expenseTypes = Array.isArray(cloudResult.state.expenseTypes) ? cloudResult.state.expenseTypes : [];
      if (!cloudResult.hasData) {
        const legacyState = loadLocalState();
        const hasLegacyData = legacyState.cards.length || legacyState.people.length ||
          legacyState.transactions.length || legacyState.payments.length || legacyState.incomes.length ||
          legacyState.monthlyStatements.length || legacyState.expenses.length;
        if (hasLegacyData && window.confirm("This browser has existing Ledgerly data, but this cloud account is empty. Migrate a copy of that data to this account? Your local browser copy will be kept.")) {
          state = normalizeState(legacyState);
          await saveCloudState(user.uid, state, blankFinanceState());
          persistedState = JSON.parse(JSON.stringify(state));
        }
      }
      document.getElementById("admin-account-button").hidden = !isAdmin;
      document.getElementById("currency-select").value = state.currency;
      render();
      stopAccessWatch = watchUserAccess(user.uid, () => {
        if (activeUser?.uid !== user.uid) return;
        state = blankFinanceState();
        authMessage = "This account is inactive. Contact your administrator.";
        renderAuthScreen();
        toast("This account is inactive. You have been signed out.", true);
        signOut(auth).catch((error) => console.error("Could not sign out an inactive account.", error));
      }, (error) => console.error("Could not monitor the account's active status.", error));
    } catch (error) {
      if (activeUser?.uid !== user.uid) return;
      console.error("Could not load the signed-in user's Firebase data.", error);
      await signOut(auth);
      authMessage = "Could not load your account data. Check Firestore setup and security rules.";
      renderAuthScreen();
    }
  }

  async function showAdminPanel() {
    if (!isAdmin) return;
    const root = document.getElementById("modal-root");
    root.innerHTML = `<div class="modal-backdrop" data-admin-close><section class="modal admin-modal" role="dialog" aria-modal="true" aria-labelledby="admin-modal-title">
      <div class="modal-header"><div><h2 id="admin-modal-title">Account maintenance</h2><p>Create accounts and activate or deactivate access.</p></div><button class="modal-close" type="button" data-admin-close aria-label="Close">×</button></div>
      <div class="modal-form"><form id="admin-create-form"><div class="form-grid">
        <label class="form-field full"><span>Email</span><input type="email" name="email" autocomplete="off" required></label>
        <label class="form-field full"><span>Temporary password (at least 10 characters)</span><span class="password-input-wrap"><input type="password" name="password" minlength="10" autocomplete="new-password" required><button class="password-toggle" type="button" data-password-toggle aria-label="Show password" aria-pressed="false">Show</button></span></label>
      </div><div class="form-actions"><span></span><div class="form-actions-right"><button class="button primary" type="submit">Create active account</button></div></div></form>
      <div id="admin-user-list" class="admin-user-list" aria-live="polite">Loading accounts…</div></div>
    </section></div>`;
    bindPasswordToggles(root);
    root.querySelector("[data-admin-close]").addEventListener("click", (event) => {
      if (event.target.hasAttribute("data-admin-close")) root.innerHTML = "";
    });
    const refreshUsers = async () => {
      const list = root.querySelector("#admin-user-list");
      list.textContent = "Loading accounts…";
      try {
        const users = await listManagedUsers();
        list.innerHTML = users.map((user) => `<div class="admin-user-row"><div><strong>${escapeHtml(user.email || "(no email)")}</strong><small>${user.admin ? "Administrator" : user.disabled ? "Inactive" : "Active"}</small></div><button class="button small" type="button" data-user-uid="${escapeHtml(user.uid)}" data-enabled="${!user.disabled}" ${user.admin || user.uid === activeUser.uid ? "disabled" : ""}>${user.admin ? "Admin account" : user.disabled ? "Activate" : "Deactivate"}</button></div>`).join("") || '<p class="page-subtitle">No accounts found.</p>';
        list.querySelectorAll("[data-user-uid]").forEach((button) => button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            await setManagedUserEnabled(button.dataset.userUid, button.dataset.enabled === "true");
            toast("Account status updated.");
            await refreshUsers();
          } catch (error) {
            console.error("Could not update account status.", error);
            toast(error.message || "Could not update this account.", true);
            button.disabled = false;
          }
        }));
      } catch (error) {
        console.error("Could not load managed accounts.", error);
        list.textContent = "Could not load accounts. Confirm that the admin Cloud Function is deployed.";
      }
    };
    root.querySelector("#admin-create-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        await createManagedUser(form.elements.email.value.trim(), form.elements.password.value);
        form.reset();
        toast("Account created and active. Share its temporary password securely.");
        await refreshUsers();
      } catch (error) {
        console.error("Could not create managed account.", error);
        toast(error.message || "Could not create this account.", true);
      } finally {
        submit.disabled = false;
      }
    });
    await refreshUsers();
  }

  function bindPasswordToggles(root) {
    root.querySelectorAll("[data-password-toggle]").forEach((button) => {
      button.addEventListener("click", () => {
        const input = button.parentElement.querySelector("input");
        const isVisible = input.type === "text";
        input.type = isVisible ? "password" : "text";
        button.textContent = isVisible ? "Show" : "Hide";
        button.setAttribute("aria-label", `${isVisible ? "Show" : "Hide"} password`);
        button.setAttribute("aria-pressed", String(!isVisible));
      });
    });
  }

  function pageHeading(title, subtitle, actions) {
    return `<div class="page-heading"><div><div class="eyebrow">YOUR MONEY, MADE CLEAR</div><h1>${title}</h1><p class="page-subtitle">${subtitle}</p></div><div class="heading-actions">${actions || ""}</div></div>`;
  }

  function emptyState(title, description, action) {
    return `<div class="empty-state"><strong>${title}</strong>${description}${action ? `<div style="margin-top:13px">${action}</div>` : ""}</div>`;
  }

  function render() {
    if (temporarilyHiddenPages.has(activePage) || !pageTitles[activePage]) activePage = "dashboard";
    document.getElementById("breadcrumb-current").textContent = pageTitles[activePage];
    document.getElementById("currency-select").value = state.currency;
    document.querySelectorAll(".nav-link").forEach((button) => button.classList.toggle("active", button.dataset.page === activePage));
    const root = document.getElementById("page-content");
    root.classList.toggle("monthly-sheet-page", activePage === "monthly");
    root.classList.toggle("monthly-sheet-view-mode", activePage === "monthly" && monthlySheetViewMode === "view");
    const previousMonthlyScroll = activePage === "monthly"
      ? Array.from(root.querySelectorAll(".sheet-scroll"), (element) => element.scrollLeft)
      : [];
    if (activePage === "dashboard") root.innerHTML = renderDashboard();
    if (activePage === "monthly") root.innerHTML = renderMonthlySheet();
    if (activePage === "expenses") root.innerHTML = renderExpenses();
    if (activePage === "transactions") root.innerHTML = renderTransactions();
    if (activePage === "import") root.innerHTML = renderStatementImport();
    if (activePage === "payments") root.innerHTML = renderPayments();
    if (activePage === "cards") root.innerHTML = renderCards();
    if (activePage === "people") root.innerHTML = renderPeople();
    if (activePage === "monthly") {
      const scrollers = root.querySelectorAll(".sheet-scroll");
      if (previousMonthlyScroll.length) {
        scrollers.forEach((element, index) => { element.scrollLeft = previousMonthlyScroll[index] || 0; });
      } else {
        scrollMonthlySheetsToCurrentMonth(scrollers);
      }
    }
    bindPageEvents();
  }

  function scrollMonthlySheetsToCurrentMonth(scrollers) {
    scrollers.forEach((scroller) => {
      const currentMonth = scroller.querySelector(".current-month-column");
      if (!currentMonth) return;
      const stickyCells = scroller.querySelector(".direct-monthly-sheet")
        ? [".sheet-card-head", ".sheet-card-subhead"]
        : scroller.querySelector(".income-sheet") ? [".sheet-card-cell"] : [];
      const stickyWidth = stickyCells.reduce((width, selector) => {
        const cell = scroller.querySelector(selector);
        return width + (cell ? cell.getBoundingClientRect().width : 0);
      }, 0);
      const monthLeft = currentMonth.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scroller.scrollLeft;
      scroller.scrollLeft = Math.max(0, monthLeft - stickyWidth);
    });
  }

  function renderDashboard() {
    const periodLabel = periodMode === "year" ? String(reportYear) : monthLabel(periodMonth);
    const periodSpend = reportBasis === "dueDate"
      ? periodMode === "year" ? cardYearTotal("dueAmount", reportYear) : cardMonthTotal("dueAmount", periodMonth)
      : periodMode === "year" ? selectedYearTotal(state.transactions, reportBasis, reportYear) : selectedTotal(state.transactions, reportBasis, periodMonth);
    const periodPayments = periodMode === "year" ? cardYearTotal("paid", reportYear) : cardMonthTotal("paid", periodMonth);
    const balance = totalCardBalance();
    const recordedIncome = periodMode === "year" ? incomeForYear(reportYear) : incomeForMonth(periodMonth);
    const basisName = { purchaseDate: "purchase date", statementDate: "statement date", dueDate: "due date" }[reportBasis];
    const actions = `<button class="button" data-page="monthly">＋ Enter monthly total</button><button class="button primary" data-action="add-payment">＋ Record payment</button>`;
    const cards = `<div class="cards-grid">
      <div class="metric-card"><div class="metric-top"><span class="metric-label">SPENDING ${periodMode === "year" ? "THIS YEAR" : "THIS MONTH"}</span><span class="metric-icon violet">↗</span></div><div class="metric-value">${money(periodSpend)}</div><div class="metric-foot">Based on ${basisName}</div></div>
      <div class="metric-card"><div class="metric-top"><span class="metric-label">PAYMENTS ${periodMode === "year" ? "THIS YEAR" : "THIS MONTH"}</span><span class="metric-icon green">↙</span></div><div class="metric-value">${money(periodPayments)}</div><div class="metric-foot">Payments recorded in ${periodLabel}</div></div>
      <div class="metric-card"><div class="metric-top"><span class="metric-label">CURRENT BALANCE</span><span class="metric-icon amber">◷</span></div><div class="metric-value">${money(balance)}</div><div class="metric-foot">Recorded amounts − payments</div></div>
      <div class="metric-card"><div class="metric-top"><span class="metric-label">${periodMode === "year" ? "YEARLY INCOME" : "INCOME THIS MONTH"}</span><span class="metric-icon blue">♙</span></div><div class="metric-value">${money(recordedIncome)}</div><div class="metric-foot">Recorded 15th and 30th cutoff salaries</div></div>
    </div>`;
    const chart = renderChart();
    const [utilizationYear, utilizationMonthNumber] = utilizationMonth.split("-").map(Number);
    const cardList = state.cards.length ? `<div class="card-list">${orderedCards().map((card) => {
      const limit = Number(card.limit || 0);
      const monthData = cardMonthData(card, utilizationYear, utilizationMonthNumber - 1);
      const utilizationBalance = Math.max(monthData.balance, 0);
      const utilization = limit > 0 ? utilizationBalance / limit * 100 : 0;
      const usedPercent = Math.min(utilization, 100);
      const usedPie = limit > 0
        ? `<span class="credit-use-pie${utilization > 100 ? " over-limit" : ""}" role="img" aria-label="${escapeHtml(`${card.name}: ${money(utilizationBalance)} used of ${money(limit)} limit in ${monthLabel(utilizationMonth)}, ${utilization.toFixed(0)}% utilized${utilization > 100 ? ", over limit" : ""}`)}" title="${escapeHtml(`${money(utilizationBalance)} used of ${money(limit)} limit in ${monthLabel(utilizationMonth)}`)}" style="--used-angle:${(usedPercent * 3.6).toFixed(1)}deg"></span>`
        : "";
      return `<div class="card-row"><span class="mini-card"></span><div class="card-row-info"><div class="card-row-name">${escapeHtml(card.name)}</div><div class="card-row-number">${escapeHtml(card.bank)} ···· ${escapeHtml(card.last4 || "—")}</div></div>${usedPie}<div class="card-row-balance">${money(utilizationBalance)}<small>${limit ? `${utilization.toFixed(0)}% used · limit ${money(limit)}` : "limit not set"} · ${escapeHtml(monthLabel(utilizationMonth))}</small></div></div>`;
    }).join("")}<div class="credit-use-legend"><span><i class="credit-use-key used"></i>Used</span><span><i class="credit-use-key available"></i>Available</span></div></div>` : emptyState("No cards added yet", "Add a card to start tracking your balances.", `<button class="button small" data-action="add-card">＋ Add a card</button>`);
    const recent = [...state.transactions].sort((a, b) => (b.purchaseDate || "").localeCompare(a.purchaseDate || "")).slice(0, 5);
    const recentRows = recent.length ? recent.map((item) => transactionRow(item, false)).join("") : `<tr><td colspan="5" class="empty-cell">No transactions yet. Add a transaction to see it here.</td></tr>`;
    return `${pageHeading("Your overview", "A clear picture of your cards, spending and payments.", actions)}
      <div class="period-controls" style="margin-bottom:14px"><select id="dashboard-period" aria-label="Report period"><option value="month" ${periodMode === "month" ? "selected" : ""}>Monthly report</option><option value="year" ${periodMode === "year" ? "selected" : ""}>Yearly report</option></select>${periodMode === "year" ? `<select id="dashboard-year" aria-label="Report year">${yearOptions(reportYear)}</select>` : `<select id="dashboard-month" aria-label="Report month">${monthOptions(periodMonth)}</select>`}<select id="report-basis" aria-label="Report date basis"><option value="purchaseDate" ${reportBasis === "purchaseDate" ? "selected" : ""}>By purchase date</option><option value="statementDate" ${reportBasis === "statementDate" ? "selected" : ""}>By statement date</option><option value="dueDate" ${reportBasis === "dueDate" ? "selected" : ""}>By due date</option></select></div>
      ${cards}
      <div class="overview-grid"><section class="panel"><div class="panel-header"><div><h2 class="panel-title">Monthly due vs payment</h2><div class="panel-caption">${periodMode === "year" ? `${reportYear} · months ranked high to low` : "Last 6 months · months ranked high to low"}</div></div><div class="chart-panel-controls"><div class="chart-filter-control"><label for="dashboard-chart-sort">Rank months by</label><select id="dashboard-chart-sort" aria-label="Rank months by amount due or payments"><option value="due" ${dashboardChartSortBy === "due" ? "selected" : ""}>Amount due</option><option value="paid" ${dashboardChartSortBy === "paid" ? "selected" : ""}>Payments</option></select></div><div class="chart-filter-control"><label for="dashboard-chart-card-filter">Credit card</label><select id="dashboard-chart-card-filter" aria-label="Filter monthly graph by credit card">${chartCardFilterOptions()}</select></div></div></div><div class="panel-body">${chart}</div></section>
      <section class="panel"><div class="panel-header"><div><h2 class="panel-title">Credit limit vs actual use</h2><div class="panel-caption">Outstanding balance compared with each card limit · ${escapeHtml(monthLabel(utilizationMonth))}</div></div><div class="period-controls"><label for="utilization-month">Month</label><select id="utilization-month" aria-label="Utilization month">${monthOptions(utilizationMonth)}</select><button class="icon-button" data-page="cards">Manage →</button></div></div><div class="panel-body">${cardList}</div></section></div>
      <section class="panel line-chart-panel"><div class="panel-header"><div><h2 class="panel-title">Payment vs due amount by month</h2><div class="panel-caption">${periodMode === "year" ? `${reportYear} · monthly trend` : "Last 6 months · hover or focus a point to see how much remains unpaid"}</div></div><div class="chart-filter-control"><label for="dashboard-line-chart-card-filter">Credit card</label><select id="dashboard-line-chart-card-filter" aria-label="Filter line graph by credit card">${lineChartCardFilterOptions()}</select></div></div><div class="panel-body">${renderDuePaymentLineChart()}</div></section>
      <section class="panel table-panel"><div class="panel-header"><div><h2 class="panel-title">Recent transactions</h2><div class="panel-caption">Latest recorded card activity</div></div></div><div class="table-wrap"><table><thead><tr><th class="table-first">DESCRIPTION</th><th>CARD</th><th>PURCHASE DATE</th><th>DUE DATE</th><th>AMOUNT</th></tr></thead><tbody>${recentRows}</tbody></table></div></section>`;
  }

  function chartCardFilterOptions() {
    const cards = orderedCards();
    if (dashboardChartCardFilterId && !cards.some((card) => card.id === dashboardChartCardFilterId)) {
      dashboardChartCardFilterId = "";
      sessionStorage.removeItem("ledgerly.dashboard-chart-card-filter");
    }
    return `<option value="" ${dashboardChartCardFilterId ? "" : "selected"}>All cards</option>${cards.map((card) => `<option value="${escapeHtml(card.id)}" ${card.id === dashboardChartCardFilterId ? "selected" : ""}>${escapeHtml(card.name)}</option>`).join("")}`;
  }

  function lineChartCardFilterOptions() {
    const cards = orderedCards();
    if (dashboardLineChartCardFilterId && !cards.some((card) => card.id === dashboardLineChartCardFilterId)) {
      dashboardLineChartCardFilterId = "";
      sessionStorage.removeItem("ledgerly.dashboard-line-chart-card-filter");
    }
    return `<option value="" ${dashboardLineChartCardFilterId ? "" : "selected"}>All cards</option>${cards.map((card) => `<option value="${escapeHtml(card.id)}" ${card.id === dashboardLineChartCardFilterId ? "selected" : ""}>${escapeHtml(card.name)}</option>`).join("")}`;
  }

  function monthlyDuePaymentData(cardFilterId = dashboardChartCardFilterId) {
    const cards = orderedCards().filter((card) => !cardFilterId || card.id === cardFilterId);
    const months = [];
    const monthCount = periodMode === "year" ? 12 : 6;
    for (let offset = monthCount - 1; offset >= 0; offset -= 1) {
      const date = periodMode === "year" ? new Date(reportYear, 11 - offset, 1) : new Date(today.getFullYear(), today.getMonth() - offset, 1);
      const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      const [year, month] = value.split("-").map(Number);
      const totals = cards.reduce((sum, card) => {
        const data = cardMonthData(card, year, month - 1);
        sum.due += data.dueAmount;
        sum.paid += data.paid;
        return sum;
      }, { due: 0, paid: 0 });
      const paidPercent = totals.due > 0 ? totals.paid / totals.due * 100 : null;
      months.push({
        value,
        label: new Intl.DateTimeFormat(undefined, { month: "short" }).format(date),
        ...totals,
        gap: totals.due - totals.paid,
        paidPercent,
        paidLabel: paidPercent === null ? "—" : `${paidPercent.toFixed(0)}% paid`
      });
    }
    return months;
  }

  function renderChart() {
    const months = monthlyDuePaymentData().sort((first, second) =>
      second[dashboardChartSortBy] - first[dashboardChartSortBy] || first.value.localeCompare(second.value));
    const max = Math.max(...months.flatMap((item) => [item.due, item.paid]), 1);
    const chartBars = (item) => {
      const dueHeight = item.due > 0 ? Math.max(item.due / max * 140, 2) : 0;
      const paidHeight = item.paid > 0 ? Math.max(item.paid / max * 140, 2) : 0;
      const current = item.value === periodMonth ? " current" : "";
      const detail = `${monthLabel(item.value)} · Amount due: ${money(item.due)} · Payments: ${money(item.paid)} · ${item.paidPercent === null ? "No amount due to calculate payment percentage" : `${item.paidPercent.toFixed(1)}% of amount due paid`}`;
      return `<div class="chart-month-group" tabindex="0" aria-label="${escapeHtml(detail)}" data-tooltip="${escapeHtml(detail)}" title="${escapeHtml(detail)}"><div class="chart-month-bars"><div class="chart-bar due${current}" style="height:${dueHeight}px" title="Due: ${escapeHtml(money(item.due))}" aria-label="Due ${escapeHtml(money(item.due))}"></div><div class="chart-bar paid${current}" style="height:${paidHeight}px" title="Paid: ${escapeHtml(money(item.paid))}" aria-label="Paid ${escapeHtml(money(item.paid))}"></div></div><div class="chart-label">${item.label}</div><div class="chart-coverage">${item.paidLabel}</div></div>`;
    };
    return `<div class="chart-area${periodMode === "year" ? " yearly-chart" : ""}">${months.map(chartBars).join("")}</div><div class="chart-legend"><span class="legend-key"><i class="legend-dot due"></i>Amount due</span><span class="legend-key"><i class="legend-dot paid"></i>Payments</span>${dashboardChartCardFilterId ? `<span class="chart-filter-caption">${escapeHtml(cardById(dashboardChartCardFilterId)?.name || "")}</span>` : ""}</div>`;
  }

  function renderDuePaymentLineChart() {
    const months = monthlyDuePaymentData(dashboardLineChartCardFilterId);
    const width = 880;
    const height = 270;
    const left = 100;
    const right = 18;
    const top = 18;
    const bottom = 45;
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;
    const max = Math.max(...months.flatMap((item) => [item.due, item.paid]), 1);
    const x = (index) => left + index * plotWidth / Math.max(months.length - 1, 1);
    const y = (value) => top + plotHeight - value / max * plotHeight;
    const grid = Array.from({ length: 5 }, (_, index) => {
      const value = max * (4 - index) / 4;
      const gridY = y(value);
      const label = new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: state.currency,
        notation: "compact",
        maximumFractionDigits: 1
      }).format(value);
      return `<line class="line-chart-grid" x1="${left}" y1="${gridY}" x2="${width - right}" y2="${gridY}"></line><text class="line-chart-axis-label" x="${left - 9}" y="${gridY + 3}" text-anchor="end">${escapeHtml(label)}</text>`;
    }).join("");
    const line = (field, className) => {
      const points = months.map((item, index) => `${x(index)},${y(item[field])}`).join(" ");
      const markers = months.map((item, index) => {
        const gap = item.gap >= 0 ? `Unpaid gap: ${money(item.gap)}` : `Payments exceed amount due by: ${money(Math.abs(item.gap))}`;
        const detail = `${monthLabel(item.value)} · Amount due: ${money(item.due)} · Payments: ${money(item.paid)} · ${gap}`;
        return `<g class="line-chart-point ${className}${item.value === periodMonth ? " current" : ""}" tabindex="0" role="img" aria-label="${escapeHtml(detail)}"><title>${escapeHtml(detail)}</title><circle cx="${x(index)}" cy="${y(item[field])}" r="5"></circle></g>`;
      }).join("");
      return `<polyline class="line-chart-series ${className}" points="${points}"></polyline>${markers}`;
    };
    const labels = months.map((item, index) => `<text class="line-chart-month-label" x="${x(index)}" y="${height - 16}" text-anchor="middle">${escapeHtml(item.label)}</text>`).join("");
    const selectedCard = dashboardLineChartCardFilterId ? `<span class="chart-filter-caption">${escapeHtml(cardById(dashboardLineChartCardFilterId)?.name || "")}</span>` : "";
    return `<div class="due-payment-line-chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Monthly amount due and payment line graph">${grid}${line("due", "due")}${line("paid", "paid")}${labels}</svg></div><div class="chart-legend line-chart-legend"><span class="legend-key"><i class="line-legend-key due"></i>Amount due</span><span class="legend-key"><i class="line-legend-key paid"></i>Payments</span><span class="line-chart-gap-note">Point details show the unpaid gap (due minus payment).</span>${selectedCard}</div>`;
  }

  function renderMonthlySheet() {
    const isViewMode = monthlySheetViewMode === "view";
    const selectedTotalCell = (value) => monthlySheetShowSelectedTotal ? `<td class="sheet-annual-value">${value}</td>` : "";
    const incomeSelectedTotalCell = (value) => monthlySheetShowSelectedTotal ? `<td class="sheet-number">${value}</td>` : "";
    const cards = orderedCards();
    const displayedCards = displayedMonthlyCards().filter((card) =>
      monthlySheetPayrollCutoff === "all" || !card.paymentDay || card.paymentDay === monthlySheetPayrollCutoff
    );
    const months = monthlySheetMonths.map((index) => {
      return {
        index,
        label: new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(reportYear, index, 1))
      };
    });
    const yearSelector = searchableFilterDropdown("monthly-sheet-year", "Report year", reportYear,
      Array.from({ length: 9 }, (_, index) => String(today.getFullYear() - 4 + index))
        .map((year) => ({ value: year, label: year })));
    const cardFilter = searchableFilterDropdown("monthly-sheet-card-filter", "Credit card", monthlyCardFilterId,
      [{ value: "", label: "All credit cards" }, ...cards.map((card) => ({ value: card.id, label: card.name }))]);
    const payrollCutoffFilter = searchableFilterDropdown("monthly-sheet-payroll-cutoff", "Payroll day", monthlySheetPayrollCutoff,
      [{ value: "all", label: "All" }, { value: "15", label: "15th" }, { value: "30", label: "30th" }]);
    const monthLabels = Array.from({ length: 12 }, (_, index) =>
      new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(reportYear, index, 1))
    );
    const selectedMonthLabel = monthlySheetMonths.length === 12
      ? "All months"
      : monthlySheetMonths.length > 1 && monthlySheetMonths.every((month, index) => index === 0 || month === monthlySheetMonths[index - 1] + 1)
        ? `${monthLabels[monthlySheetMonths[0]]} – ${monthLabels[monthlySheetMonths[monthlySheetMonths.length - 1]]}`
        : monthlySheetMonths.length === 1 ? monthLabels[monthlySheetMonths[0]] : `${monthlySheetMonths.length} months selected`;
    const monthCheckboxes = monthLabels.map((label, index) =>
      `<label class="month-filter-option" data-month-label="${escapeHtml(label.toLowerCase())}"><input type="checkbox" value="${index}" ${monthlySheetMonths.includes(index) ? "checked" : ""}><span>${label}</span></label>`
    ).join("");
    const monthFilter = `<div class="searchable-filter-control"><span class="month-filter-label">Months</span><details class="month-filter-picker months-picker"><summary class="month-filter-trigger" title="${escapeHtml(selectedMonthLabel)}" aria-label="Select months, current selection: ${escapeHtml(selectedMonthLabel)}">${escapeHtml(selectedMonthLabel)}</summary><div class="month-filter-menu"><label for="monthly-sheet-month-search">Search months</label><input id="monthly-sheet-month-search" type="search" placeholder="Type a month name" autocomplete="off"><div class="month-filter-actions"><button class="button small" type="button" data-month-filter-action="select-visible">Select visible</button><button class="button small" type="button" data-month-filter-action="clear">Clear</button></div><div class="month-filter-options" role="group" aria-label="Select months">${monthCheckboxes}</div><button class="button primary month-filter-apply" type="button" data-month-filter-action="apply">Apply</button></div></details></div>`;
    const selectedTotalToggle = `<label class="sheet-total-toggle" for="monthly-sheet-show-selected-total"><input id="monthly-sheet-show-selected-total" type="checkbox" ${monthlySheetShowSelectedTotal ? "checked" : ""}>Show selected totals</label>`;
    const currentMonthClass = (month) => month.index === today.getMonth() ? " current-month-column" : "";
    const monthHeaders = months.map((month) => `<th class="${currentMonthClass(month)}">${month.label}</th>`).join("");
    const cardRows = displayedCards.map((card) => {
      const cardBalance = cardTotals(card).balance;
      const monthData = months.map((month) => cardMonthData(card, reportYear, month.index));
      const sums = {
        amountDue: monthData.reduce((sum, item) => sum + item.dueAmount, 0),
        payment: monthData.reduce((sum, item) => sum + item.paid, 0),
        interest: monthData.reduce((sum, item) => sum + item.interest, 0),
        balance: monthData.reduce((sum, item) => sum + item.balance, 0)
      };
      const cardInfo = `<strong>${escapeHtml(card.name)}</strong><span>${escapeHtml(card.bank)}${card.last4 ? ` ···· ${escapeHtml(card.last4)}` : ""}</span><small>${isViewMode ? "" : `Sort no. ${escapeHtml(card.sortNo)}<br>`}Payroll payment day: ${card.paymentDay ? `${escapeHtml(card.paymentDay)}th` : "Not set"}<br>Limit ${card.limit ? money(card.limit) : "not set"}<br>Current balance ${money(cardBalance)}</small>`;
      const statementRows = [
        `<tr class="sheet-data-row"><th class="sheet-card-name" rowspan="5">${cardInfo}</th><th class="sheet-row-label">Amount / total</th>${months.map((month) => {
          const data = cardMonthData(card, reportYear, month.index);
          return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${isViewMode ? (data.dueAmount ? money(data.dueAmount) : "—") : `<input class="sheet-edit-input" type="number" min="0" step="0.01" aria-label="${escapeHtml(card.name)} ${month.label} amount due" data-month-edit="amountDue" data-card-id="${escapeHtml(card.id)}" data-month="${data.month}" value="${data.dueAmount || ""}" placeholder="0.00">`}</td>`;
        }).join("")}${selectedTotalCell(money(sums.amountDue))}</tr>`,
        `<tr class="sheet-data-row"><th class="sheet-row-label">Payment (total)</th>${months.map((month) => {
          const data = cardMonthData(card, reportYear, month.index);
          return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${isViewMode ? (data.paid ? money(data.paid) : "—") : `<input class="sheet-edit-input" type="number" min="0" step="0.01" aria-label="${escapeHtml(card.name)} ${month.label} total payment" data-month-edit="payment" data-card-id="${escapeHtml(card.id)}" data-month="${data.month}" value="${data.paid || ""}" placeholder="0.00">`}</td>`;
        }).join("")}${selectedTotalCell(money(sums.payment))}</tr>`,
        `<tr class="sheet-data-row sheet-balance-row"><th class="sheet-row-label">Balance</th>${monthData.map((data, index) => `<td class="sheet-month-start sheet-number${currentMonthClass(months[index])} ${data.balance > 0 ? "sheet-unpaid" : "sheet-paid"}">${money(data.balance)}</td>`).join("")}${selectedTotalCell(money(sums.balance))}</tr>`,
        `<tr class="sheet-data-row"><th class="sheet-row-label">Due date</th>${months.map((month) => {
          const data = cardMonthData(card, reportYear, month.index);
          const dueStatus = dueDateStatusClass(data.dueDate, data.paid > 0 || hasPaymentForDueDate(card.id, data.dueDate));
          return `<td class="sheet-month-start${currentMonthClass(month)}">${isViewMode ? `<span class="sheet-view-date ${dueStatus}">${formatDate(data.dueDate)}</span>${dueDateInfoIcon(dueStatus)}` : `<div class="sheet-due-date-control"><input class="sheet-edit-input sheet-date-input ${dueStatus}" type="date" aria-label="${escapeHtml(card.name)} ${month.label} due date" data-month-edit="dueDate" data-card-id="${escapeHtml(card.id)}" data-month="${data.month}" value="${escapeHtml(data.dueDate)}">${dueDateInfoIcon(dueStatus)}</div>`}</td>`;
        }).join("")}${selectedTotalCell("—")}</tr>`,
        `<tr class="sheet-data-row sheet-card-end"><th class="sheet-row-label">Interest (reference)</th>${months.map((month) => {
          const data = cardMonthData(card, reportYear, month.index);
          return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${isViewMode ? (data.interest ? money(data.interest) : "—") : `<input class="sheet-edit-input" type="number" min="0" step="0.01" aria-label="${escapeHtml(card.name)} ${month.label} interest reference" data-month-edit="interest" data-card-id="${escapeHtml(card.id)}" data-month="${data.month}" value="${data.interest || ""}" placeholder="0.00">`}</td>`;
        }).join("")}${selectedTotalCell(money(sums.interest))}</tr>`
      ];
      return statementRows.join("");
    }).join("");
    const totalRow = (label, field, badgeClass) => `<tr class="sheet-total-row"><th class="sheet-row-label" colspan="2">${label}</th>${months.map((month) => {
      const total = displayedCards.reduce((sum, card) => sum + cardMonthData(card, reportYear, month.index)[field], 0);
      return `<td class="sheet-number${currentMonthClass(month)}"><span class="sheet-total-badge ${badgeClass}">${money(total)}</span></td>`;
    }).join("")}${monthlySheetShowSelectedTotal ? `<td class="sheet-annual-value"><span class="sheet-total-badge ${badgeClass}">${money(displayedCards.reduce((sum, card) => sum + months.reduce((monthTotal, month) => monthTotal + cardMonthData(card, reportYear, month.index)[field], 0), 0))}</span></td>` : ""}</tr>`;
    const totalsLabel = monthlyCardFilterId && displayedCards.length
      ? escapeHtml(displayedCards[0].name.toUpperCase())
      : monthlySheetPayrollCutoff === "all" ? "ALL CARDS" : `${monthlySheetPayrollCutoff}TH PAYROLL`;
    const totalsRow = `${totalRow(`${totalsLabel} · AMOUNT DUE`, "dueAmount", "sheet-total-amount-due")}${totalRow(`${totalsLabel} · PAYMENTS`, "paid", "sheet-total-payments")}${totalRow(`${totalsLabel} · BALANCE`, "balance", "sheet-total-balance")}`;
    const empty = !displayedCards.length ? `<tr><td colspan="${months.length + 2 + Number(monthlySheetShowSelectedTotal)}" class="empty-cell">${state.cards.length ? "No cards match the selected credit card and payroll day filters." : isViewMode ? "No credit cards have been added." : "Add a credit card, then enter its monthly total directly in the sheet."}</td></tr>` : "";
    const allCutoffsSelected = monthlySheetPayrollCutoff === "all";
    const salaryColumnsPerMonth = allCutoffsSelected ? 3 : 1;
    const incomeColumns = months.map((month) => allCutoffsSelected
      ? `<th class="sheet-month-start${currentMonthClass(month)}">15th cutoff</th><th class="${currentMonthClass(month)}">30th cutoff</th><th class="${currentMonthClass(month)}">Month total</th>`
      : `<th class="sheet-month-start${currentMonthClass(month)}">${monthlySheetPayrollCutoff}th cutoff</th>`
    ).join("");
    const incomeTotals = months.map((month) => {
      const monthKey = `${reportYear}-${String(month.index + 1).padStart(2, "0")}`;
      const monthIncome = state.incomes.filter((income) => income.month === monthKey);
      if (allCutoffsSelected) {
        const firstCutoff = monthIncome.filter((income) => income.cutoff === "15").reduce((sum, income) => sum + Number(income.amount || 0), 0);
        const secondCutoff = monthIncome.filter((income) => income.cutoff === "30").reduce((sum, income) => sum + Number(income.amount || 0), 0);
        return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${money(firstCutoff)}</td><td class="sheet-number${currentMonthClass(month)}">${money(secondCutoff)}</td><td class="sheet-number${currentMonthClass(month)}">${money(firstCutoff + secondCutoff)}</td>`;
      }
      const cutoffTotal = monthIncome.filter((income) => income.cutoff === monthlySheetPayrollCutoff)
        .reduce((sum, income) => sum + Number(income.amount || 0), 0);
      return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${money(cutoffTotal)}</td>`;
    }).join("");
    const incomePeople = state.people.map((person) => {
      const monthlyCells = months.map((month) => {
        const monthKey = `${reportYear}-${String(month.index + 1).padStart(2, "0")}`;
        if (allCutoffsSelected) {
          const firstCutoff = incomeByPersonMonthCutoff(person.id, monthKey, "15");
          const secondCutoff = incomeByPersonMonthCutoff(person.id, monthKey, "30");
          return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${money(firstCutoff)}</td><td class="sheet-number${currentMonthClass(month)}">${money(secondCutoff)}</td><td class="sheet-number${currentMonthClass(month)}">${money(firstCutoff + secondCutoff)}</td>`;
        }
        const cutoffIncome = incomeByPersonMonthCutoff(person.id, monthKey, monthlySheetPayrollCutoff);
        return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${money(cutoffIncome)}</td>`;
      }).join("");
      const rangeIncome = state.incomes.filter((income) => {
        if (income.personId !== person.id || String(income.month || "").slice(0, 4) !== String(reportYear)) return false;
        const monthIndex = Number(String(income.month).slice(5, 7)) - 1;
        return (allCutoffsSelected || income.cutoff === monthlySheetPayrollCutoff) && monthlySheetMonths.includes(monthIndex);
      })
        .reduce((sum, income) => sum + Number(income.amount || 0), 0);
      return `<tr><td class="sheet-card-cell"><strong>${escapeHtml(person.name)}</strong><span>${escapeHtml(person.note || "Salary income")}</span><small>Income recorded for ${reportYear}</small></td>${monthlyCells}${incomeSelectedTotalCell(money(rangeIncome))}</tr>`;
    }).join("");
    const incomeAnnualTotal = months.reduce((total, month) => {
      const monthKey = `${reportYear}-${String(month.index + 1).padStart(2, "0")}`;
      return total + state.incomes.filter((income) => income.month === monthKey && (allCutoffsSelected || income.cutoff === monthlySheetPayrollCutoff))
        .reduce((sum, income) => sum + Number(income.amount || 0), 0);
    }, 0);
    const incomeTotalRow = `<tr class="sheet-total-row"><th class="sheet-card-cell">ALL INCOME TOTAL</th>${incomeTotals}${incomeSelectedTotalCell(money(incomeAnnualTotal))}</tr>`;
    const incomeEmpty = !state.people.length ? `<tr><td colspan="${months.length * salaryColumnsPerMonth + 1 + Number(monthlySheetShowSelectedTotal)}" class="empty-cell">Add a person and record their 15th and 30th cutoff salary amounts.</td></tr>` : "";
    return `${pageHeading("Monthly credit card sheet", isViewMode ? `Read-only card details for selected months.` : `A spreadsheet view for selected months: due date, bill amount, payments and estimated amount still due.`)}
      <div class="sheet-toolbar"><div class="period-controls">${yearSelector}${cardFilter}${payrollCutoffFilter}${monthFilter}${selectedTotalToggle}<button class="button small sheet-view-toggle" id="monthly-sheet-view-toggle" type="button" aria-pressed="${isViewMode}">${isViewMode ? "Edit mode" : "View mode"}</button></div><span class="sheet-tip">Opens at ${new Intl.DateTimeFormat(undefined, { month: "long" }).format(today)} · scroll sideways to view other months. Frozen card details stay in view.</span></div>
      <section class="panel sheet-panel"><div class="sheet-scroll"><table class="monthly-sheet direct-monthly-sheet"><thead><tr class="month-groups"><th class="sheet-card-head">CREDIT CARD /</th><th class="sheet-card-subhead">MONTHLY DETAIL</th>${monthHeaders}${monthlySheetShowSelectedTotal ? "<th>SELECTED TOTAL</th>" : ""}</tr></thead><tbody>${cardRows || empty}${cardRows ? totalsRow : ""}</tbody></table></div></section>
      ${isViewMode ? "" : `<div class="report-note"><strong>Fast monthly entry:</strong> type the month's total card amount, total payment, due date, and optional interest reference directly into the cells. You do not need a separate transaction for every date. Payment is one monthly total per card; it is not split by person. Balance is calculated as monthly amount − payment; interest is displayed for reference only. Existing dated transactions and payments are used as the starting totals until you edit that month here.</div>
      <div class="sheet-section-heading"><div><h2>Salary by cutoff</h2><p>Enter each month's actual salary separately. 15th covers the first cutoff; 30th covers the second cutoff (including the last day of shorter months).</p></div></div>
      <section class="panel sheet-panel"><div class="sheet-scroll"><table class="monthly-sheet income-sheet"><thead><tr class="month-groups"><th class="sheet-card-head" rowspan="2">PERSON</th>${months.map((month) => `<th class="${month.index === today.getMonth() ? "current-month-column" : ""}" colspan="${salaryColumnsPerMonth}">${month.label}</th>`).join("")}${monthlySheetShowSelectedTotal ? '<th rowspan="2">SELECTED TOTAL</th>' : ""}</tr><tr class="month-columns">${incomeColumns}</tr></thead><tbody>${incomePeople || incomeEmpty}${incomePeople ? incomeTotalRow : ""}</tbody></table></div></section>`}`;
  }

  function csvField(value) {
    let text = String(value == null ? "" : value);
    if (/^[\t\r =+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  function exportMonthlyCsv() {
    const allCutoffsSelected = monthlySheetPayrollCutoff === "all";
    const rows = [["Credit card", "Bank", "Last 4 digits", "Credit limit", "Payroll payment day", "Current calculated balance"]];
    monthlySheetMonths.forEach((index) => {
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(reportYear, index, 1));
      rows[0].push(`${label} amount / total`, `${label} payment total`, `${label} balance`, `${label} due date`, `${label} interest reference`);
    });
    rows[0].push("Selected months total amount", "Selected months total payments", "Selected months total interest reference", "Selected months total balance");
    displayedMonthlyCards().filter((card) => allCutoffsSelected || !card.paymentDay || card.paymentDay === monthlySheetPayrollCutoff).forEach((card) => {
      const row = [card.name, card.bank, card.last4 || "", Number(card.limit || 0), card.paymentDay ? `${card.paymentDay}th` : "", cardTotals(card).balance];
      monthlySheetMonths.forEach((index) => {
        const data = cardMonthData(card, reportYear, index);
        row.push(data.dueAmount, data.paid, data.balance, data.dueDate, data.interest);
      });
      const range = monthlySheetMonths.map((index) => cardMonthData(card, reportYear, index));
      row.push(range.reduce((sum, item) => sum + item.dueAmount, 0), range.reduce((sum, item) => sum + item.paid, 0),
        range.reduce((sum, item) => sum + item.interest, 0), range.reduce((sum, item) => sum + item.balance, 0));
      rows.push(row);
    });
    rows.push([]);
    rows.push(["SALARY BY CUTOFF"]);
    const incomeHeader = ["Person"];
    monthlySheetMonths.forEach((index) => {
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(reportYear, index, 1));
      if (allCutoffsSelected) incomeHeader.push(`${label} 15th cutoff`, `${label} 30th cutoff`, `${label} total`);
      else incomeHeader.push(`${label} ${monthlySheetPayrollCutoff}th cutoff`);
    });
    incomeHeader.push("Selected months total");
    rows.push(incomeHeader);
    state.people.forEach((person) => {
      const row = [person.name];
      monthlySheetMonths.forEach((index) => {
        const month = `${reportYear}-${String(index + 1).padStart(2, "0")}`;
        if (allCutoffsSelected) {
          const first = incomeByPersonMonthCutoff(person.id, month, "15");
          const second = incomeByPersonMonthCutoff(person.id, month, "30");
          row.push(first, second, first + second);
        } else {
          row.push(incomeByPersonMonthCutoff(person.id, month, monthlySheetPayrollCutoff));
        }
      });
      row.push(state.incomes.filter((income) => {
        if (income.personId !== person.id || (!allCutoffsSelected && income.cutoff !== monthlySheetPayrollCutoff) || String(income.month || "").slice(0, 4) !== String(reportYear)) return false;
        const monthIndex = Number(String(income.month).slice(5, 7)) - 1;
        return monthlySheetMonths.includes(monthIndex);
      })
        .reduce((sum, income) => sum + Number(income.amount || 0), 0));
      rows.push(row);
    });
    const csv = `\uFEFF${rows.map((row) => row.map(csvField).join(",")).join("\r\n")}`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `credit-card-monthly-sheet-${reportYear}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Monthly sheet exported as an Excel-ready CSV.");
  }

  function transactionRow(item, includeActions) {
    const card = cardById(item.cardId);
    const person = personById(item.personId);
    return `<tr><td class="table-first"><strong>${escapeHtml(item.description)}</strong>${person ? `<div class="muted" style="font-size:9px;margin-top:3px">Paid by ${escapeHtml(person.name)}</div>` : ""}</td><td>${card ? escapeHtml(card.name) : '<span class="muted">Card removed</span>'}</td><td>${formatDate(item.purchaseDate)}</td>${dueDateCell(item.dueDate, item.cardId)}<td class="amount">${money(item.amount)}</td>${includeActions ? `<td><button class="icon-button" data-edit="transaction" data-id="${escapeHtml(item.id)}" aria-label="Edit transaction">Edit</button><button class="icon-button" data-delete="transaction" data-id="${escapeHtml(item.id)}" aria-label="Delete transaction">×</button></td>` : ""}</tr>`;
  }

  function renderTransactions() {
    const actions = `<button class="button primary" data-action="add-transaction">＋ Add transaction</button>`;
    const basisLabel = { purchaseDate: "Sale date", postDate: "Post date", statementDate: "Statement date", dueDate: "Due date" }[reportBasis];
    const filtered = state.transactions.filter((item) => {
      const dateMatches = String(item[reportBasis] || "").slice(0, 7) === periodMonth;
      const searchMatches = !transactionSearch || `${item.description} ${cardById(item.cardId)?.name || ""}`.toLowerCase().includes(transactionSearch.toLowerCase());
      return dateMatches && searchMatches;
    }).sort((a, b) => (b[reportBasis] || "").localeCompare(a[reportBasis] || ""));
    const rows = filtered.length ? filtered.map((item) => transactionRow(item, true)).join("") : `<tr><td colspan="6" class="empty-cell">No transactions found for ${escapeHtml(monthLabel(periodMonth))}.</td></tr>`;
    const total = filtered.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    return `${pageHeading("Transactions", "Track card charges by purchase, statement or due date.", actions)}
      <section class="panel"><div class="panel-header"><div><h2 class="panel-title">${escapeHtml(monthLabel(periodMonth))} activity</h2><div class="panel-caption">${filtered.length} transaction${filtered.length === 1 ? "" : "s"} · Total ${money(total)}</div></div><div class="period-controls"><select id="transaction-month" aria-label="Filter month">${monthOptions(periodMonth)}</select><select id="report-basis" aria-label="Filter date basis"><option value="purchaseDate" ${reportBasis === "purchaseDate" ? "selected" : ""}>Sale date</option><option value="postDate" ${reportBasis === "postDate" ? "selected" : ""}>Post date</option><option value="dueDate" ${reportBasis === "dueDate" ? "selected" : ""}>Due date</option></select></div></div>
      <div class="filter-bar"><input id="transaction-search" type="search" placeholder="Search description or card…" value="${escapeHtml(transactionSearch)}" aria-label="Search transactions"></div>
      <div class="table-wrap"><table><thead><tr><th class="table-first">DESCRIPTION / PAID BY</th><th>CARD</th><th>SALE DATE</th><th>POST DATE</th><th>DUE DATE</th><th>AMOUNT</th><th></th></tr></thead><tbody>${filtered.length ? filtered.map((item) => {
        const card = cardById(item.cardId);
        const person = personById(item.personId);
        return `<tr><td class="table-first"><strong>${escapeHtml(item.description)}</strong>${person ? `<div class="muted" style="font-size:9px;margin-top:3px">Paid by ${escapeHtml(person.name)}</div>` : ""}</td><td>${card ? escapeHtml(card.name) : '<span class="muted">Card removed</span>'}</td><td>${formatDate(item.purchaseDate)}</td><td>${formatDate(item.postDate || item.statementDate)}</td>${dueDateCell(item.dueDate, item.cardId)}<td class="amount">${money(item.amount)}</td><td><button class="icon-button" data-edit="transaction" data-id="${escapeHtml(item.id)}" aria-label="Edit transaction">Edit</button><button class="icon-button" data-delete="transaction" data-id="${escapeHtml(item.id)}" aria-label="Delete transaction">×</button></td></tr>`;
      }).join("") : `<tr><td colspan="7" class="empty-cell">No transactions found for ${escapeHtml(monthLabel(periodMonth))}.</td></tr>`}</tbody></table></div></section><div class="report-note">Report is filtered by <strong>${basisLabel.toLowerCase()}</strong>. Add statement and due dates to each charge to include it in those reports.</div>`;
  }

  function renderStatementImport() {
    const selectedCardId = importState.cardId || state.cards[0]?.id || "";
    const rows = importState.rows.map((row, index) => `<tr>
      <td><input type="checkbox" data-import-field="selected" data-index="${index}" ${row.selected ? "checked" : ""} aria-label="Import ${escapeHtml(row.description)}"></td>
      <td><input class="import-edit" data-import-field="saleDate" data-index="${index}" type="date" value="${escapeHtml(row.saleDate)}" aria-label="Sale date"></td>
      <td><input class="import-edit" data-import-field="postDate" data-index="${index}" type="date" value="${escapeHtml(row.postDate)}" aria-label="Post date"></td>
      <td><input class="import-edit" data-import-field="dueDate" data-index="${index}" type="date" value="${escapeHtml(row.dueDate || "")}" aria-label="Due date"></td>
      <td><input class="import-edit import-description" data-import-field="description" data-index="${index}" value="${escapeHtml(row.description)}" aria-label="Description"></td>
      <td><input class="import-edit import-amount" data-import-field="amount" data-index="${index}" type="number" step="0.01" value="${escapeHtml(row.amount)}" aria-label="Amount"></td>
      <td><span class="status-pill pending">Review</span></td>
      </tr>`).join("");
    const cardOptions = optionList(state.cards, selectedCardId, "Select a card");
    const importButton = importState.rows.length ? `<button class="button primary" data-action="commit-statement-import">Import selected rows</button>` : "";
    const columnSelect = (field, label, required) => `<label class="form-field"><span>${label}${required ? " *" : ""}</span><select data-column-map="${field}">${columnOptions(importState.spreadsheetHeaders, importState.spreadsheetMapping[field], required)}</select></label>`;
    const spreadsheetMapping = importState.spreadsheetHeaders.length ? `<div class="spreadsheet-mapping">
      ${columnSelect("saleDate", "Purchase / sale date", true)}
      ${columnSelect("description", "Merchant / description", true)}
      ${columnSelect("amount", "Transaction amount", true)}
      ${columnSelect("postDate", "Post / statement date", false)}
      ${columnSelect("dueDate", "Due date", false)}
    </div><div class="spreadsheet-actions"><span>Choose the matching columns, then verify the preview below. Refunds should remain negative.</span><button class="button primary" data-action="build-spreadsheet-preview">Preview rows</button></div>` : "";
    return `${pageHeading("Import card transactions", "Excel or CSV gives more reliable results than statement-image OCR. Upload a spreadsheet, map its columns and review the rows before saving.")}
      <section class="panel importer-panel"><div class="panel-header"><div><h2 class="panel-title">1. Choose card and date options</h2><div class="panel-caption">Files are processed locally in this browser; they are not uploaded.</div></div></div>
      <div class="import-controls">
        <label class="form-field"><span>Credit card *</span><select id="import-card" required ${importState.busy ? "disabled" : ""}>${cardOptions}</select></label>
        <label class="form-field"><span>Year shown on statement *</span><select id="import-year">${yearOptions(Number(importState.year) || today.getFullYear())}</select></label>
        <label class="form-field"><span>Statement due date (optional)</span><input id="import-due-date" type="date" value="${escapeHtml(importState.dueDate || "")}"></label>
      </div>
      <div class="spreadsheet-import">
        <h2>2. Upload an Excel or CSV file</h2>
        <p>Use a row per purchase with columns for date, description and amount. .xlsx, .xls and .csv files are supported.</p>
        <a class="template-link" download="credit-card-import-template.csv" href="data:text/csv;charset=utf-8,Purchase%20Date%2CDescription%2CAmount%2CPost%20Date%0A2026-10-01%2CGrocery%20store%2C1250.00%2C2026-10-02">Download a sample CSV template</a>
        <input id="spreadsheet-file" type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv">
        <label class="date-order-control"><span>Order for ambiguous text dates (e.g. 05/06/2026)</span><select id="import-date-order"><option value="MDY" ${importState.dateOrder !== "DMY" ? "selected" : ""}>Month / day / year</option><option value="DMY" ${importState.dateOrder === "DMY" ? "selected" : ""}>Day / month / year</option></select></label>
        ${importState.spreadsheetHeaders.length ? `<div class="spreadsheet-file-name">${escapeHtml(importState.fileName)} · ${importState.spreadsheetData.length} data rows detected</div>${spreadsheetMapping}` : ""}
      </div>
      <details class="ocr-import"><summary>Or try importing from a statement image or PDF (OCR may be inaccurate)</summary>
        <div class="upload-zone"><strong>Choose a statement image or PDF</strong><p>Supports JPG, PNG, WebP, and PDF. Carefully check all recognized dates and amounts.</p><input id="statement-file" type="file" accept="image/*,.pdf,application/pdf"><span class="file-name">${escapeHtml(importState.ocrFileName || "No file selected")}</span></div>
      </details>
      <div class="import-status" role="status">${escapeHtml(importState.progress || "Select a card and file to begin.")}</div>${importState.error ? `<div class="import-error" role="alert">${escapeHtml(importState.error)}</div>` : ""}
      ${importState.rows.length ? `<div class="import-results-header"><div><strong>${importState.rows.length} possible transaction${importState.rows.length === 1 ? "" : "s"} found</strong><span>Verify every amount and date against the original before importing.</span></div>${importButton}</div><div class="table-wrap import-table-wrap"><table class="import-table"><thead><tr><th><input id="select-all-import" type="checkbox" checked aria-label="Select all rows"></th><th>SALE DATE</th><th>POST DATE</th><th>DUE DATE</th><th>DESCRIPTION</th><th>AMOUNT</th><th>REVIEW</th></tr></thead><tbody>${rows}</tbody></table></div>` : ""}
      </section>
      <div class="report-note"><strong>Privacy:</strong> Your file and extracted data stay in this browser. Excel support is downloaded from a public CDN when first needed. OCR additionally downloads the OCR engine and language model. Imported amounts use the app's selected currency; change the currency selector to PHP for peso values. Changing currency does not convert amounts.</div>`;
  }

  function columnOptions(headers, selected, required) {
    const options = headers.map((header, index) => `<option value="${index}" ${String(index) === String(selected) ? "selected" : ""}>${escapeHtml(header || `Column ${index + 1}`)}</option>`).join("");
    return `${required ? '<option value="">Choose a column</option>' : '<option value="">Not used</option>'}${options}`;
  }

  const OCR_CDN = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1";
  const PDF_CDN = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174";
  const XLSX_CDN = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
  const monthNumbers = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

  function loadScript(src, globalName) {
    if (window[globalName]) return Promise.resolve(window[globalName]);
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-library="${globalName}"]`);
      const script = existing || document.createElement("script");
      const onLoad = () => window[globalName] ? resolve(window[globalName]) : reject(new Error(`${globalName} did not initialize.`));
      const onError = () => {
        script.remove();
        reject(new Error(`Could not load ${globalName}. Check your internet connection and retry.`));
      };
      script.addEventListener("load", onLoad, { once: true });
      script.addEventListener("error", onError, { once: true });
      if (!existing) {
        script.dataset.library = globalName;
        script.src = src;
        script.async = true;
        document.head.appendChild(script);
      }
    });
  }

  function guessSpreadsheetMapping(headers) {
    const find = (pattern) => {
      const index = headers.findIndex((header) => pattern.test(String(header)));
      return index < 0 ? "" : String(index);
    };
    return {
      saleDate: find(/purchase\s*date|sale\s*date|transaction\s*date|trans\s*date|^date$/i),
      description: find(/description|merchant|transaction\s*details|details|particulars|narration/i),
      amount: find(/peso\s*amount|transaction\s*amount|^amount$|^debit$|^credit$|^total$/i),
      postDate: find(/post\s*date|posting\s*date|statement\s*date/i),
      dueDate: find(/due\s*date|payment\s*due/i)
    };
  }

  function spreadsheetDate(value, xlsx, dateOrder) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      const parts = xlsx.SSF.parse_date_code(value);
      if (parts) return `${parts.y}-${String(parts.m).padStart(2, "0")}-${String(parts.d).padStart(2, "0")}`;
    }
    const text = String(value || "").trim();
    const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (iso) return `${iso[1]}-${String(Number(iso[2])).padStart(2, "0")}-${String(Number(iso[3])).padStart(2, "0")}`;
    const numeric = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (numeric) {
      let first = Number(numeric[1]);
      let second = Number(numeric[2]);
      let year = Number(numeric[3]);
      if (year < 100) year += year < 50 ? 2000 : 1900;
      if (first > 12 || (first <= 12 && second <= 12 && dateOrder === "DMY")) [first, second] = [second, first];
      const month = first;
      const day = second;
      if (month < 1 || month > 12 || day < 1 || day > 31) return "";
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) {
      return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
    }
    return "";
  }

  function spreadsheetAmount(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    const text = String(value == null ? "" : value).trim();
    const negative = /^\s*\(.*\)\s*$/.test(text);
    const cleaned = text.replace(/[(),\s$₱€£]/g, "").replace(/,/g, "").replace(/[^\d.+-]/g, "");
    const amount = Number(cleaned);
    return Number.isFinite(amount) ? (negative ? -Math.abs(amount) : amount) : NaN;
  }

  function salaryMonthFromCell(value, xlsx) {
    const text = String(value == null ? "" : value).trim();
    if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(text)) return text;
    const date = spreadsheetDate(value, xlsx, "MDY");
    return isValidIsoDate(date) ? date.slice(0, 7) : "";
  }

  function salaryMonthFromParts(monthValue, yearValue) {
    const monthText = String(monthValue == null ? "" : monthValue).trim().toLowerCase();
    const yearText = String(yearValue == null ? "" : yearValue).trim();
    const monthNames = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const monthIndex = /^\d{1,2}$/.test(monthText)
      ? Number(monthText) - 1
      : monthNames.findIndex((name) => name === monthText || name.slice(0, 3) === monthText);
    const year = Number(yearText);
    if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11
      || !/^\d{4}$/.test(yearText) || year < 1) return "";
    return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  }

  function salaryCutoffFromCell(value) {
    const text = String(value == null ? "" : value).trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    if (text.startsWith("15")) return "15";
    if (text.startsWith("30")) return "30";
    return "";
  }

  function salaryCategoryFromCell(value) {
    const text = String(value == null ? "" : value).trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!text || ["regular", "regularsalary", "salary"].includes(text)) return "regular";
    if (text === "bonus") return "bonus";
    if (text === "adjustment") return "adjustment";
    if (["13thmonth", "thirteenthmonth"].includes(text)) return "13th-month";
    if (text === "other") return "other";
    return "";
  }

  function isValidIsoDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return false;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return date.getFullYear() === Number(match[1])
      && date.getMonth() === Number(match[2]) - 1
      && date.getDate() === Number(match[3]);
  }

  async function downloadSalaryTemplate() {
    try {
      const JSZIP_CDN = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
      const JSZip = await loadScript(JSZIP_CDN, "JSZip");
      const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const monthValues = monthNames;
      const yearValues = [];
      for (let offset = -24; offset <= 12; offset += 1) {
        const date = new Date(today.getFullYear(), today.getMonth() + offset, 1);
        if (!yearValues.includes(date.getFullYear())) yearValues.push(date.getFullYear());
      }
      const receivedDateValues = [];
      for (const year of yearValues) {
        for (let monthNumber = 1; monthNumber <= 12; monthNumber += 1) {
          const month = `${year}-${String(monthNumber).padStart(2, "0")}`;
          const endDay = new Date(year, monthNumber, 0).getDate();
          receivedDateValues.push(`${month}-15`, `${month}-${String(endDay).padStart(2, "0")}`);
        }
      }
      const personNames = [...new Set(state.people.map((person) => String(person.name || "").trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b));
      if (!personNames.length) personNames.push("");

      const instructionRows = [
        ["Field", "Instructions"],
        ["Person", "Required. Enter the person's name exactly as shown in People & income."],
        ["Month", "Required. Select the salary month from the dropdown."],
        ["Year", "Required. Select the salary year from the dropdown."],
        ["Pay Cutoff", "Required. Select 15 or 30 from the dropdown."],
        ["Amount", "Required. Enter a number greater than or equal to zero."],
        ["Received Date", "Defaults automatically: 15th for cutoff 15; the month's last day for cutoff 30. You can type or select a date to override it."],
        ["Category", "Select Regular salary, Bonus, Adjustment, 13th month, or Other from the dropdown."],
        ["Remarks", "Optional details, up to 500 characters."],
        ["Duplicate rule", "Each person can have one entry per month, category, and cutoff. Use the other cutoff for another entry in that category."]
      ];
      const escapeXml = (value) => String(value == null ? "" : value)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
      const inlineCell = (reference, value) =>
        `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
      const rowXml = (rowNumber, cells) => `<row r="${rowNumber}">${cells.join("")}</row>`;
      const entriesHeader = [
        "Person", "Month", "Year", "Pay Cutoff", "Amount", "Received Date", "Category", "Remarks"
      ];
      const entryRows = [
        rowXml(1, entriesHeader.map((value, index) => inlineCell(`${"ABCDEFGH"[index]}1`, value)))
      ];
      for (let row = 2; row <= 201; row += 1) {
        const formula = `IF(OR(B${row}="",C${row}="",D${row}=""),"",IF(D${row}=15,DATE(C${row},MATCH(B${row},MonthList,0),15),EOMONTH(DATE(C${row},MATCH(B${row},MonthList,0),1),0)))`;
        entryRows.push(rowXml(row, [`<c r="F${row}" s="1" t="str"><f>${formula}</f><v></v></c>`]));
      }

      const listRows = [["Person", "Month", "Year", "Received Date"]];
      const listLength = Math.max(personNames.length, monthValues.length, yearValues.length, receivedDateValues.length);
      for (let index = 0; index < listLength; index += 1) {
        listRows.push([
          personNames[index] == null ? "" : personNames[index],
          monthValues[index] == null ? "" : monthValues[index],
          yearValues[index] == null ? "" : yearValues[index],
          receivedDateValues[index] == null ? "" : receivedDateValues[index]
        ]);
      }
      const listXmlRows = listRows.map((values, rowIndex) => rowXml(
        rowIndex + 1,
        values.map((value, columnIndex) => inlineCell(`${"ABCD"[columnIndex]}${rowIndex + 1}`, value))
      ));
      const instructionXmlRows = instructionRows.map((values, rowIndex) => rowXml(
        rowIndex + 1,
        values.map((value, columnIndex) => inlineCell(`${"AB"[columnIndex]}${rowIndex + 1}`, value))
      ));
      const validationXml = [
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="A2:A201"><formula1>PersonList</formula1></dataValidation>`,
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="B2:B201"><formula1>MonthList</formula1></dataValidation>`,
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="C2:C201"><formula1>YearList</formula1></dataValidation>`,
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="D2:D201"><formula1>&quot;15,30&quot;</formula1></dataValidation>`,
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="F2:F201"><formula1>ReceivedDateList</formula1></dataValidation>`,
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="G2:G201"><formula1>&quot;Regular salary,Bonus,Adjustment,13th month,Other&quot;</formula1></dataValidation>`
      ].join("");
      const worksheetXml = (dimension, rows, columns, options = {}) =>
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<dimension ref="${dimension}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews>` +
        `<sheetFormatPr defaultRowHeight="15"/><cols>${columns}</cols><sheetData>${rows.join("")}</sheetData>` +
        `${options.autoFilter ? `<autoFilter ref="${options.autoFilter}"/>` : ""}` +
        `${options.validations ? `<dataValidations count="6">${validationXml}</dataValidations>` : ""}` +
        `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>` +
        `</worksheet>`;
      const columnWidths = (widths) => widths.map(([index, width]) =>
        `<col min="${index}" max="${index}" width="${width}" customWidth="1"/>`
      ).join("");
      const zip = new JSZip();
      zip.file("[Content_Types].xml",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        `</Types>`);
      zip.file("_rels/.rels",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`);
      zip.file("xl/workbook.xml",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<bookViews><workbookView/></bookViews><sheets>` +
        `<sheet name="Salary Entries" sheetId="1" r:id="rId1"/>` +
        `<sheet name="Instructions" sheetId="2" r:id="rId2"/>` +
        `<sheet name="Lists" sheetId="3" state="hidden" r:id="rId3"/>` +
        `</sheets><definedNames>` +
        `<definedName name="PersonList">Lists!$A$2:$A$${personNames.length + 1}</definedName>` +
        `<definedName name="MonthList">Lists!$B$2:$B$${monthValues.length + 1}</definedName>` +
        `<definedName name="YearList">Lists!$C$2:$C$${yearValues.length + 1}</definedName>` +
        `<definedName name="ReceivedDateList">Lists!$D$2:$D$${receivedDateValues.length + 1}</definedName>` +
        `</definedNames><calcPr calcId="191029" fullCalcOnLoad="1" forceFullCalc="1"/></workbook>`);
      zip.file("xl/_rels/workbook.xml.rels",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` +
        `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>` +
        `<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`);
      zip.file("xl/styles.xml",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>` +
        `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
        `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
        `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
        `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
        `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>` +
        `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
        `</styleSheet>`);
      zip.file("xl/worksheets/sheet1.xml", worksheetXml(
        "A1:H201",
        entryRows,
        columnWidths([[1, 24], [2, 16], [3, 10], [4, 14], [5, 14], [6, 17], [7, 18], [8, 42]]),
        { autoFilter: "A1:G1", validations: true }
      ));
      zip.file("xl/worksheets/sheet2.xml", worksheetXml(
        `A1:B${instructionRows.length}`,
        instructionXmlRows,
        columnWidths([[1, 20], [2, 100]])
      ));
      zip.file("xl/worksheets/sheet3.xml", worksheetXml(
        `A1:D${listRows.length}`,
        listXmlRows,
        columnWidths([[1, 24], [2, 17], [3, 10], [4, 17]])
      ));

      const file = await zip.generateAsync({
        type: "uint8array",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      });
      const blob = new Blob([file], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "salary-entries-template.xlsx";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Salary Excel template downloaded.");
    } catch (error) {
      console.error("Could not create the salary Excel template.", error);
      toast(error instanceof Error ? error.message : "Could not create the salary Excel template.", true);
    }
  }

  async function processSalaryUpload(file) {
    if (!file) return;
    salaryImportState = { fileName: file.name, rows: [], error: "", busy: true };
    render();
    try {
      if (!/\.(xlsx|xls)$/i.test(file.name)) throw new Error("Choose an Excel workbook (.xlsx or .xls).");
      if (file.size > 20 * 1024 * 1024) throw new Error("Please choose a file smaller than 20 MB.");
      const xlsx = await loadScript(XLSX_CDN, "XLSX");
      const workbook = xlsx.read(await file.arrayBuffer(), { type: "array", cellDates: true, raw: true });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error("The workbook has no worksheets.");
      const values = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: "" });
      if (!values.length) throw new Error("The first worksheet is empty.");
      const headers = values[0].map((value) => String(value == null ? "" : value).trim().toLowerCase().replace(/[^a-z0-9]/g, ""));
      const findColumn = (...names) => headers.findIndex((header) => names.includes(header));
      const columns = {
        person: findColumn("person", "personname"),
        month: findColumn("salarymonth", "month"),
        year: findColumn("year", "salaryyear"),
        cutoff: findColumn("paycutoff", "cutoff"),
        amount: findColumn("amount", "salaryamount"),
        payDate: findColumn("receiveddate", "paydate"),
        category: findColumn("category", "salarycategory"),
        remarks: findColumn("remarks", "details", "otherdetails")
      };
      const usesSeparateMonthYear = headers.includes("month") && !headers.includes("salarymonth");
      const requiredColumns = ["person", "month", ...(usesSeparateMonthYear ? ["year"] : []), "cutoff", "amount"];
      const missingColumns = requiredColumns.filter((column) => columns[column] < 0);
      if (missingColumns.length) {
        throw new Error(`Missing required columns: ${missingColumns.map((column) => ({
          person: "Person", month: usesSeparateMonthYear ? "Month" : "Salary Month", year: "Year",
          cutoff: "Pay Cutoff", amount: "Amount"
        })[column]).join(", ")}.`);
      }
      const dataRows = values.slice(1).map((cells, index) => ({ cells, rowNumber: index + 2 }))
        .filter(({ cells }) => cells.some((value) => String(value == null ? "" : value).trim() !== ""));
      if (!dataRows.length) throw new Error("No salary data rows were found in the first worksheet.");
      const existingKeys = new Set(state.incomes.map(incomeEntryKey));
      const stagedKeys = new Set();
      const getCell = (cells, column) => column < 0 ? "" : cells[column];
      const rows = dataRows.map(({ cells, rowNumber }) => {
        const personName = String(getCell(cells, columns.person) || "").trim();
        const monthRaw = getCell(cells, columns.month);
        const yearRaw = getCell(cells, columns.year);
        const cutoffRaw = getCell(cells, columns.cutoff);
        const amountRaw = getCell(cells, columns.amount);
        const payDateRaw = getCell(cells, columns.payDate);
        const categoryRaw = getCell(cells, columns.category);
        const remarks = String(getCell(cells, columns.remarks) || "").trim();
        const month = usesSeparateMonthYear
          ? salaryMonthFromParts(monthRaw, yearRaw)
          : salaryMonthFromCell(monthRaw, xlsx);
        const cutoff = salaryCutoffFromCell(cutoffRaw);
        const category = salaryCategoryFromCell(categoryRaw);
        const amount = spreadsheetAmount(amountRaw);
        const hasPayDate = String(payDateRaw == null ? "" : payDateRaw).trim() !== "";
        const personMatches = state.people.filter((person) => person.name.trim().toLowerCase() === personName.toLowerCase());
        const person = personMatches.length === 1 ? personMatches[0] : null;
        const payDate = hasPayDate
          ? spreadsheetDate(payDateRaw, xlsx, "MDY")
          : month && cutoff ? cutoffDate(month, cutoff) : "";
        const errors = [];
        if (!personName) errors.push("Person is required");
        else if (!personMatches.length) errors.push("Person name not found");
        else if (personMatches.length > 1) errors.push("Person name is ambiguous");
        if (!month) errors.push(usesSeparateMonthYear
          ? "Month and Year are required and must be valid"
          : "Salary Month must be YYYY-MM or an Excel date");
        if (!cutoff) errors.push("Pay Cutoff must be 15 or 30");
        if (!String(amountRaw == null ? "" : amountRaw).trim() || !Number.isFinite(amount) || amount < 0) {
          errors.push("Amount must be a number greater than or equal to zero");
        }
        if (!category) errors.push("Category is not recognized");
        if (hasPayDate && !isValidIsoDate(payDate)) errors.push("Received Date is invalid");
        if (remarks.length > 500) errors.push("Remarks may not exceed 500 characters");
        const entry = { personName, personId: person?.id || "", month, monthRaw, cutoff, cutoffRaw, amount, amountRaw, payDate, payDateRaw, category, categoryRaw, remarks, errors, rowNumber };
        if (entry.personId && entry.month && entry.cutoff && entry.category) {
          const key = incomeEntryKey(entry);
          if (existingKeys.has(key) || stagedKeys.has(key)) {
            errors.push("Duplicate person, month, category, and cutoff");
          }
          stagedKeys.add(key);
        }
        return entry;
      });
      salaryImportState = { fileName: file.name, rows, error: "", busy: false };
    } catch (error) {
      console.error("Salary workbook upload failed.", error);
      salaryImportState = {
        fileName: file.name,
        rows: [],
        error: error instanceof Error ? error.message : "Could not read the salary workbook.",
        busy: false
      };
    } finally {
      render();
      const fileInput = document.getElementById("salary-import-file");
      if (fileInput) fileInput.value = "";
    }
  }

  function commitSalaryUpload() {
    if (!salaryImportState || salaryImportState.busy || !salaryImportState.rows.length) return;
    if (salaryImportState.rows.some((row) => row.errors.length)) {
      toast("Correct all invalid rows before importing.", true);
      return;
    }
    const usedKeys = new Set(state.incomes.map(incomeEntryKey));
    const newEntries = [];
    for (const row of salaryImportState.rows) {
      const entry = {
        personId: row.personId,
        month: row.month,
        cutoff: row.cutoff,
        amount: row.amount,
        payDate: row.payDate,
        category: row.category,
        remarks: row.remarks
      };
      const key = incomeEntryKey(entry);
      if (usedKeys.has(key)) {
        toast(`A ${salaryCategoryLabel(row.category)} entry already exists for ${monthLabel(row.month)} with the ${row.cutoff}th cutoff. Update the workbook and upload it again.`, true);
        return;
      }
      usedKeys.add(key);
      newEntries.push({ id: id(), ...entry });
    }
    state.incomes.push(...newEntries);
    if (!saveState()) {
      state.incomes.splice(state.incomes.length - newEntries.length);
      return;
    }
    salaryImportState = null;
    render();
    toast(`${newEntries.length} salary entr${newEntries.length === 1 ? "y" : "ies"} imported.`);
  }

  async function processSpreadsheetFile(file) {
    if (!file) return;
    importState = { ...importState, fileName: file.name, sourceType: "spreadsheet", rows: [], spreadsheetHeaders: [], spreadsheetData: [], spreadsheetMapping: {}, error: "", progress: "Reading spreadsheet…", busy: true };
    render();
    try {
      if (!state.cards.length) throw new Error("Add a credit card before importing a statement.");
      if (file.size > 20 * 1024 * 1024) throw new Error("Please choose a file smaller than 20 MB.");
      const xlsx = await loadScript(XLSX_CDN, "XLSX");
      const workbook = xlsx.read(await file.arrayBuffer(), { type: "array", cellDates: false, raw: true });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error("The spreadsheet has no worksheets.");
      const values = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: "" });
      const headerCandidates = values.slice(0, 20);
      const headerIndex = headerCandidates.reduce((bestIndex, row, index, candidates) =>
        row.filter((cell) => String(cell).trim()).length > candidates[bestIndex].filter((cell) => String(cell).trim()).length ? index : bestIndex, 0);
      const headers = (values[headerIndex] || []).map((cell, index) => String(cell || "").trim() || `Column ${index + 1}`);
      const data = values.slice(headerIndex + 1).filter((row) => row.some((cell) => String(cell).trim() !== ""));
      if (!headers.length || !data.length) throw new Error("Could not find a header row followed by transaction data.");
      importState = { ...importState, spreadsheetHeaders: headers, spreadsheetData: data, spreadsheetMapping: guessSpreadsheetMapping(headers), progress: `Loaded "${sheetName}". Map the columns that contain date, description and amount.` };
      render();
    } catch (error) {
      console.error("Spreadsheet import failed.", error);
      importState.error = error instanceof Error ? error.message : "Could not read this spreadsheet.";
      importState.progress = "Spreadsheet could not be read.";
      render();
    } finally {
      importState.busy = false;
      const cardInput = document.getElementById("import-card");
      if (cardInput) cardInput.disabled = false;
    }
  }

  function buildSpreadsheetPreview() {
    const mapping = importState.spreadsheetMapping;
    if (!["saleDate", "description", "amount"].every((field) => mapping[field] !== "" && mapping[field] != null)) {
      importState.error = "Map a purchase date, description, and amount column before previewing.";
      render();
      return;
    }
    const xlsx = window.XLSX;
    let skipped = 0;
    const rows = importState.spreadsheetData.flatMap((values, index) => {
      const dateOrder = document.getElementById("import-date-order")?.value || "MDY";
      const saleDate = spreadsheetDate(values[Number(mapping.saleDate)], xlsx, dateOrder);
      const description = String(values[Number(mapping.description)] || "").trim();
      const amount = spreadsheetAmount(values[Number(mapping.amount)]);
      if (!saleDate || !description || !Number.isFinite(amount) || amount === 0) {
        skipped += 1;
        return [];
      }
      return [{
        saleDate,
        postDate: mapping.postDate ? spreadsheetDate(values[Number(mapping.postDate)], xlsx, dateOrder) : "",
        dueDate: mapping.dueDate ? spreadsheetDate(values[Number(mapping.dueDate)], xlsx, dateOrder) : "",
        description,
        amount,
        selected: true,
        sourceLine: index
      }];
    });
    if (!rows.length) {
      importState.error = "No valid transactions found. Check the mapped columns and the source spreadsheet.";
      render();
      return;
    }
    importState.rows = rows;
    importState.error = "";
    importState.progress = `Previewing ${rows.length} transactions${skipped ? `; skipped ${skipped} blank, invalid, or summary rows` : ""}.`;
    render();
  }

  function parseStatementDates(text, year) {
    const datePattern = /^\s*([A-Z]{3})\s+(\d{1,2})\s+([A-Z]{3})\s+(\d{1,2})\s+(.+)$/i;
    let previousPostMonth = 0;
    let postYear = year;
    const parsed = [];
    String(text).split(/\r?\n/).forEach((rawLine, lineIndex) => {
      const line = rawLine.replace(/\s+/g, " ").trim();
      if (!line || /PREVIOUS BALANCE|BASIC TRANSACTIONS|YOUR CARD ACTIVITIES|TRANSACTION DESCRIPTION|CURRENCY AMOUNT|PESO AMOUNT|PAGE\s+\d+/i.test(line)) return;
      const match = line.match(datePattern);
      if (!match) return;
      const saleMonth = monthNumbers[match[1].toUpperCase()];
      const saleDay = Number(match[2]);
      const postMonth = monthNumbers[match[3].toUpperCase()];
      const postDay = Number(match[4]);
      if (!saleMonth || !postMonth || saleDay < 1 || saleDay > 31 || postDay < 1 || postDay > 31) return;
      if (previousPostMonth && previousPostMonth - postMonth > 6) postYear += 1;
      previousPostMonth = postMonth;
      const tail = match[5];
      const amountMatches = [...tail.matchAll(/(\(?-?\s*\d[\d,]*\.\d{2}\)?)/g)];
      if (!amountMatches.length) return;
      const amountText = amountMatches[amountMatches.length - 1][1];
      const negative = amountText.includes("(") || amountText.trim().startsWith("-");
      const amount = Number(amountText.replace(/[(),\s]/g, "").replace(/^-/, "")) * (negative ? -1 : 1);
      if (!Number.isFinite(amount) || amount === 0) return;
      let description = tail.slice(0, amountMatches[amountMatches.length - 1].index).trim();
      description = description.replace(/\b(PHL|PHP|USD|EUR|GBP|CAD|SGD|INR)\b/gi, " ").replace(/\s+/g, " ").trim();
      if (!description || /^(PREVIOUS BALANCE|TOTAL|PAYMENT|BASIC TRANSACTIONS)$/i.test(description)) return;
      const saleYear = saleMonth > postMonth && saleMonth - postMonth > 6 ? postYear - 1 : postYear;
      const toIso = (dateYear, dateMonth, day) => `${dateYear}-${String(dateMonth).padStart(2, "0")}-${String(Math.min(day, new Date(dateYear, dateMonth, 0).getDate())).padStart(2, "0")}`;
      parsed.push({
        saleDate: toIso(saleYear, saleMonth, saleDay),
        postDate: toIso(postYear, postMonth, postDay),
        description,
        amount,
        selected: true,
        sourceLine: lineIndex
      });
    });
    return parsed;
  }

  function inferDueDate(card, postDate) {
    if (!postDate) return "";
    const [year, month, day] = postDate.split("-").map(Number);
    if (card?.dueDaysAfterStatement !== undefined && Number(card.statementDay)) {
      const statementMonth = day <= Number(card.statementDay) ? month - 1 : month;
      const statementDate = statementDateForMonth(card, year, statementMonth - 1);
      return dueDateAfterStatement(card, statementDate);
    }
    if (!Number(card?.dueDay)) return "";
    let dueYear = year;
    let dueMonth = month;
    if (Number(card.dueDay) <= day) dueMonth += 1;
    if (dueMonth > 12) {
      dueMonth = 1;
      dueYear += 1;
    }
    const lastDay = new Date(dueYear, dueMonth, 0).getDate();
    return `${dueYear}-${String(dueMonth).padStart(2, "0")}-${String(Math.min(Number(card.dueDay), lastDay)).padStart(2, "0")}`;
  }

  function pdfPageText(items) {
    const rows = [];
    items.forEach((item) => {
      if (!item.str || !item.str.trim()) return;
      const y = Math.round(item.transform[5]);
      let row = rows.find((candidate) => Math.abs(candidate.y - y) <= 2);
      if (!row) {
        row = { y, items: [] };
        rows.push(row);
      }
      row.items.push({ x: item.transform[4], text: item.str.trim() });
    });
    return rows.sort((a, b) => b.y - a.y)
      .map((row) => row.items.sort((a, b) => a.x - b.x).map((item) => item.text).join(" "))
      .join("\n");
  }

  async function processStatementFile(file) {
    if (!file) return;
    importState = { ...importState, ocrFileName: file.name, sourceType: "statement-ocr", rows: [], error: "", progress: "", busy: true };
    render();
    const progress = (message) => {
      importState.progress = message;
      const status = document.querySelector(".import-status");
      if (status) status.textContent = message;
    };
    let worker;
    try {
      if (!state.cards.length) throw new Error("Add a credit card before importing a statement.");
      if (file.size > 20 * 1024 * 1024) throw new Error("Please choose a file smaller than 20 MB.");
      const year = Number(document.getElementById("import-year")?.value) || today.getFullYear();
      const buffer = await file.arrayBuffer();
      let text = "";
      const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      if (isPdf) {
        progress("Reading PDF pages in your browser…");
        const pdfjs = await loadScript(`${PDF_CDN}/build/pdf.min.js`, "pdfjsLib");
        pdfjs.GlobalWorkerOptions.workerSrc = `${PDF_CDN}/build/pdf.worker.min.js`;
        const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
        if (pdf.numPages > 20) throw new Error("This PDF has more than 20 pages. Split it into smaller files and try again.");
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          progress(`Reading PDF page ${pageNumber} of ${pdf.numPages}…`);
          const page = await pdf.getPage(pageNumber);
          const content = await page.getTextContent();
          const pageText = pdfPageText(content.items);
          if (pageText.trim()) text += `\n${pageText}`;
        }
        if (!parseStatementDates(text, year).length) {
          progress("No selectable transaction text found. Loading local OCR for scanned pages…");
          worker = await createOcrWorker(progress);
          text = "";
          for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
            progress(`Running OCR on PDF page ${pageNumber} of ${pdf.numPages}…`);
            const page = await pdf.getPage(pageNumber);
            const viewport = page.getViewport({ scale: 1.7 });
            const canvas = document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
            const result = await worker.recognize(canvas);
            text += `\n${result.data.text}`;
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      } else if (file.type.startsWith("image/") || /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(file.name)) {
        progress("Loading local OCR engine…");
        worker = await createOcrWorker(progress);
        progress("Reading image text in your browser…");
        const image = await createImageBitmap(file);
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext("2d").drawImage(image, 0, 0);
        const result = await worker.recognize(canvas);
        text = result.data.text;
        canvas.width = 0;
        canvas.height = 0;
        image.close();
      } else {
        throw new Error("Choose a JPG, PNG, WebP, BMP, TIFF, or PDF statement.");
      }
      const rows = parseStatementDates(text, year);
      if (!rows.length) throw new Error("No transaction rows were recognized. Try a clearer scan or text-based PDF. No records were imported.");
      const targetCardId = document.getElementById("import-card")?.value || state.cards[0]?.id || "";
      const targetCard = cardById(targetCardId);
      const dueDate = document.getElementById("import-due-date")?.value || "";
      rows.forEach((row) => {
        row.dueDate = dueDate || inferDueDate(targetCard, row.postDate);
      });
      importState = {
        ...importState,
        rows,
        cardId: targetCardId,
        year,
        dueDate,
        progress: `Found ${rows.length} possible transaction rows. Review every field before importing.`
      };
      render();
    } catch (error) {
      console.error("Statement import failed.", error);
      importState.error = error instanceof Error ? error.message : "Statement import failed. Please try another file.";
      importState.progress = "Import could not be completed.";
      const status = document.querySelector(".import-status");
      if (status) status.textContent = importState.progress;
      const errorBox = document.querySelector(".import-error");
      if (errorBox) errorBox.textContent = importState.error;
      else {
        const panel = document.querySelector(".importer-panel");
        if (panel) panel.insertAdjacentHTML("beforeend", `<div class="import-error" role="alert">${escapeHtml(importState.error)}</div>`);
      }
    } finally {
      if (worker) await worker.terminate();
      importState.busy = false;
      const fileInput = document.getElementById("statement-file");
      const cardInput = document.getElementById("import-card");
      if (fileInput) fileInput.disabled = false;
      if (cardInput) cardInput.disabled = false;
    }
  }

  async function createOcrWorker(progress) {
    const tesseract = await loadScript(`${OCR_CDN}/dist/tesseract.min.js`, "Tesseract");
    return tesseract.createWorker("eng", 1, {
      workerPath: `${OCR_CDN}/dist/worker.min.js`,
      corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core.wasm.js",
      langPath: "https://tessdata.projectnaptha.com/4.0.0",
      logger: (message) => {
        if (message.status === "recognizing text" && typeof message.progress === "number") {
          progress(`Recognizing text… ${Math.round(message.progress * 100)}%`);
        }
      }
    });
  }

  function commitStatementImport() {
    const cardId = document.getElementById("import-card")?.value || "";
    const dueDate = document.getElementById("import-due-date")?.value || "";
    const card = cardById(cardId);
    if (!card) return toast("Select a credit card before importing.", true);
    const selected = importState.rows.filter((row) => row.selected);
    if (!selected.length) return toast("Select at least one transaction to import.", true);
    if (selected.some((row) => !row.description.trim() || !row.saleDate || !Number.isFinite(Number(row.amount)) || Number(row.amount) === 0)) {
      return toast("Check that each selected row has a description, sale date and non-zero amount.", true);
    }
    let imported = 0;
    let skipped = 0;
    selected.forEach((row) => {
      const duplicate = state.transactions.some((transaction) =>
        transaction.cardId === cardId &&
        transaction.purchaseDate === row.saleDate &&
        transaction.postDate === row.postDate &&
        transaction.description.toLowerCase() === row.description.trim().toLowerCase() &&
        Number(transaction.amount) === Number(row.amount));
      if (duplicate) {
        skipped += 1;
        return;
      }
      state.transactions.push({
        id: id(),
        cardId,
        description: row.description.trim(),
        amount: Number(row.amount),
        purchaseDate: row.saleDate,
        postDate: row.postDate,
        statementDate: "",
          dueDate: dueDate || row.dueDate || inferDueDate(card, row.postDate || row.saleDate),
          source: importState.sourceType || "statement-ocr"
      });
      imported += 1;
    });
    if (!imported) return toast("All selected statement rows already exist. Nothing was imported.", true);
    if (!saveState()) return;
    importState = { fileName: "", ocrFileName: "", rows: [], error: "", progress: "", busy: false, mode: "spreadsheet", spreadsheetHeaders: [], spreadsheetData: [], spreadsheetMapping: {}, dateOrder: "MDY" };
    activePage = "transactions";
    if (dueDate) {
      periodMonth = dueDate.slice(0, 7);
      reportBasis = "dueDate";
    } else {
      periodMonth = selected[0].saleDate.slice(0, 7);
      reportBasis = "purchaseDate";
    }
    render();
    toast(`${imported} transaction${imported === 1 ? "" : "s"} imported${skipped ? `; ${skipped} duplicate${skipped === 1 ? "" : "s"} skipped` : ""}.`);
  }

  function renderPayments() {
    const rows = state.payments.filter((item) => String(item.paymentDate || "").slice(0, 7) === periodMonth).sort((a, b) => (b.paymentDate || "").localeCompare(a.paymentDate || ""));
    const total = cardMonthTotal("paid", periodMonth);
    const tableRows = rows.length ? rows.map((item) => {
      const card = cardById(item.cardId);
      const person = personById(item.personId);
      return `<tr><td class="table-first"><strong>${escapeHtml(item.reference || "Card payment")}</strong>${person ? `<div class="muted" style="font-size:9px;margin-top:3px">Paid by ${escapeHtml(person.name)}</div>` : ""}</td><td>${card ? escapeHtml(card.name) : '<span class="muted">Card removed</span>'}</td><td>${formatDate(item.paymentDate)}</td><td class="amount">${money(item.amount)}</td><td><span class="status-pill">Recorded</span></td><td><button class="icon-button" data-edit="payment" data-id="${escapeHtml(item.id)}" aria-label="Edit payment">Edit</button><button class="icon-button" data-delete="payment" data-id="${escapeHtml(item.id)}" aria-label="Delete payment">×</button></td></tr>`;
    }).join("") : `<tr><td colspan="6" class="empty-cell">No payments recorded yet.</td></tr>`;
    return `${pageHeading("Payments", "Record repayments and keep your outstanding balance up to date.", `<button class="button primary" data-action="add-payment">＋ Record payment</button>`)}
      <div class="cards-grid"><div class="metric-card"><div class="metric-top"><span class="metric-label">PAYMENTS THIS MONTH</span><span class="metric-icon green">↙</span></div><div class="metric-value">${money(total)}</div><div class="metric-foot">${escapeHtml(monthLabel(periodMonth))}</div></div><div class="metric-card"><div class="metric-top"><span class="metric-label">ALL-TIME BALANCE</span><span class="metric-icon amber">◷</span></div><div class="metric-value">${money(totalCardBalance())}</div><div class="metric-foot">Recorded monthly amounts and payments</div></div></div>
      <section class="panel"><div class="panel-header"><div><h2 class="panel-title">Payment history</h2><div class="panel-caption">${rows.length} payment${rows.length === 1 ? "" : "s"} · ${escapeHtml(monthLabel(periodMonth))}</div></div><div class="period-controls"><select id="payment-month" aria-label="Payment report month">${monthOptions(periodMonth)}</select></div></div><div class="table-wrap"><table><thead><tr><th class="table-first">REFERENCE / PAID BY</th><th>CARD</th><th>PAYMENT DATE</th><th>AMOUNT</th><th>STATUS</th><th></th></tr></thead><tbody>${rows.length ? tableRows : `<tr><td colspan="6" class="empty-cell">No payments recorded in ${escapeHtml(monthLabel(periodMonth))}.</td></tr>`}</tbody></table></div></section>`;
  }

  function renderCards() {
    const rows = state.cards.length ? orderedCards().map((card) => {
      const totals = cardTotals(card);
      const limit = Number(card.limit || 0);
      const utilization = limit > 0 ? Math.max(totals.balance / limit * 100, 0) : 0;
      const nextDueDate = nextCardDueDate(card);
      const dueDays = estimatedDaysAfterStatement(card);
      const dueStatus = dueDateStatusClass(nextDueDate, hasPaymentForDueDate(card.id, nextDueDate));
      const dueStatusLabel = dueStatus === "due-date-overdue" ? "Overdue" : dueStatus === "due-date-soon" ? "Due soon" : dueStatus === "due-date-upcoming" ? "Upcoming" : "";
      const dueLabel = dueStatus === "due-date-paid" ? "Paid" : dueStatusLabel;
      const dueDisplay = nextDueDate
        ? `<span class="due-date-badge ${dueStatus}" title="${escapeHtml(formatDate(nextDueDate))}${dueDays !== "" ? ` · ${escapeHtml(dueDays)} days after statement` : ""}">Day ${Number(nextDueDate.slice(8, 10))}</span><div class="due-date-detail ${dueStatus}">${dueLabel ? `${dueLabel} · ` : ""}${escapeHtml(formatDate(nextDueDate))} ${dueDateInfoIcon(dueStatus)}</div>`
        : "—";
      return `<tr><td>${escapeHtml(card.sortNo)}</td><td class="table-first"><div class="row-title"><span class="mini-card"></span><div><strong>${escapeHtml(card.name)}</strong><div class="muted" style="font-size:9px;margin-top:3px">${escapeHtml(card.bank)} ···· ${escapeHtml(card.last4 || "—")} · Payroll ${card.paymentDay ? `${escapeHtml(card.paymentDay)}th` : "day not set"}</div></div></div></td><td>${limit ? money(limit) : "—"}</td><td>${Number(card.statementDay) ? `Day ${escapeHtml(card.statementDay)}` : "—"}</td><td>${dueDisplay}</td><td class="amount">${money(totals.balance)}</td><td>${limit ? `${utilization.toFixed(0)}%` : "—"}</td><td><button class="icon-button" data-edit="card" data-id="${escapeHtml(card.id)}">Edit</button><button class="icon-button" data-delete="card" data-id="${escapeHtml(card.id)}" aria-label="Delete ${escapeHtml(card.name)}">×</button></td></tr>`;
    }).join("") : `<tr><td colspan="9" class="empty-cell">No cards added yet. Add your first card to track its charges and balance.</td></tr>`;
    return `${pageHeading("My cards", "Manage card details, billing dates and the payroll day you plan to pay each card.", `<button class="button primary" data-action="add-card">＋ Add card</button>`)}
      <section class="panel"><div class="panel-header"><div><h2 class="panel-title">Credit cards</h2><div class="panel-caption">${state.cards.length} card${state.cards.length === 1 ? "" : "s"} · Balance is calculated from recorded charges and payments</div></div></div><div class="table-wrap"><table><thead><tr><th>SORT NO.</th><th class="table-first">CARD</th><th>CREDIT LIMIT</th><th>STATEMENT DATE</th><th>PAYMENT DUE</th><th>BALANCE</th><th>UTILIZATION</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>
      <div class="report-note">Only store the card nickname and last four digits here. Never enter a full card number, security code or PIN.</div>`;
  }

  function renderPeople() {
    if (peopleIncomePersonId && !state.people.some((person) => person.id === peopleIncomePersonId)) {
      peopleIncomePersonId = "";
      sessionStorage.removeItem("ledgerly.people-income-person");
    }
    const monthNames = Array.from({ length: 12 }, (_, index) =>
      new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(today.getFullYear(), index, 1)));
    const selectedMonthNames = peopleIncomeMonths.map((month) => monthNames[month]);
    const selectedPerson = state.people.find((person) => person.id === peopleIncomePersonId);
    const periodLabel = `${selectedMonthNames.length === 12 ? "All months" : selectedMonthNames.join(", ")} ${peopleIncomeYear}${selectedPerson ? ` · ${selectedPerson.name}` : ""}`;
    const matchesSelectedPeriod = (income) => String(income.month || "").slice(0, 4) === String(peopleIncomeYear)
      && peopleIncomeMonths.includes(Number(String(income.month || "").slice(5, 7)) - 1)
      && (!peopleIncomePersonId || income.personId === peopleIncomePersonId);
    const filteredIncomes = state.incomes.filter(matchesSelectedPeriod);
    const monthTotal = filteredIncomes.reduce((sum, income) => sum + Number(income.amount || 0), 0);
    const filteredPeople = state.people.filter((person) => !peopleIncomePersonId || person.id === peopleIncomePersonId);
    const rows = filteredPeople.length ? filteredPeople.map((person) => {
      const personIncome = filteredIncomes.filter((income) => income.personId === person.id);
      const cutoff15 = personIncome.filter((income) => income.cutoff === "15").reduce((sum, income) => sum + Number(income.amount || 0), 0);
      const cutoff30 = personIncome.filter((income) => income.cutoff === "30").reduce((sum, income) => sum + Number(income.amount || 0), 0);
      return `<tr><td class="table-first"><div class="row-title"><span class="person-avatar">${escapeHtml((person.name || "?").trim().charAt(0).toUpperCase())}</span><div><strong>${escapeHtml(person.name)}</strong>${person.note ? `<div class="muted" style="font-size:9px;margin-top:3px">${escapeHtml(person.note)}</div>` : ""}</div></div></td><td class="amount">${money(cutoff15)}</td><td class="amount">${money(cutoff30)}</td><td class="amount">${money(cutoff15 + cutoff30)}</td><td>${person.salary ? `Usual ${money(person.salary)}` : "Variable"}</td><td><button class="icon-button" data-edit="person" data-id="${escapeHtml(person.id)}">Edit</button><button class="icon-button" data-delete="person" data-id="${escapeHtml(person.id)}">×</button></td></tr>`;
    }).join("") : `<tr><td colspan="6" class="empty-cell">No people yet. Add a person before recording salary.</td></tr>`;
    const payroll = filteredIncomes.slice().sort((a, b) =>
      (a.month || "").localeCompare(b.month || "") || (a.cutoff || "").localeCompare(b.cutoff || ""));
    const payrollRows = payroll.length ? payroll.map((income) => {
      const person = personById(income.personId);
      return `<tr><td class="table-first"><strong>${escapeHtml(person ? person.name : "Former person")}</strong></td><td>${escapeHtml(monthLabel(income.month))}</td><td>${income.cutoff === "15" ? "15th cutoff (1–15)" : "30th cutoff (16–end of month)"}</td><td>${formatDate(income.payDate)}</td><td>${escapeHtml(salaryCategoryLabel(income.category))}</td><td class="salary-remarks">${escapeHtml(income.remarks || "—")}</td><td class="amount">${money(income.amount)}</td><td><button class="icon-button" data-edit="income" data-id="${escapeHtml(income.id)}">Edit</button><button class="icon-button" data-delete="income" data-id="${escapeHtml(income.id)}">×</button></td></tr>`;
    }).join("") : `<tr><td colspan="8" class="empty-cell">No salary recorded for ${escapeHtml(periodLabel)}.</td></tr>`;
    const recordButton = state.people.length ? `<button class="button primary" data-action="add-income">＋ Record salary</button>` : "";
    const salaryFileActions = `<button class="button" type="button" data-action="download-salary-template">↓ Download Excel template</button><button class="button" type="button" data-action="select-salary-file">↑ Upload Excel</button><input id="salary-import-file" type="file" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" hidden>`;
    const yearFilter = searchableFilterDropdown("people-income-year", "Year", peopleIncomeYear, peopleIncomeYearOptions());
    const personFilter = searchableFilterDropdown("people-income-person", "Person", peopleIncomePersonId, peopleIncomePersonOptions());
    const monthFilter = peopleIncomeMonthFilter();
    return `${pageHeading("People & income", "Enter the actual salary amount received in each month; the two cutoff amounts can change monthly.", `<button class="button" data-action="add-person">＋ Add person</button>${recordButton}${salaryFileActions}`)}
      ${renderSalaryImportPanel()}
      <div class="period-controls salary-period-controls">${yearFilter}${monthFilter}${personFilter}</div>
      <details class="panel salary-accordion" data-salary-accordion="people"${salaryPeopleExpanded ? " open" : ""}><summary class="panel-header salary-accordion-header"><div><h2 class="panel-title">Salary by person · ${escapeHtml(periodLabel)}</h2><div class="panel-caption">Monthly amounts come from the two cutoff entries, not a fixed salary.</div></div></summary><div class="table-wrap"><table><thead><tr><th class="table-first">PERSON</th><th>15TH CUTOFF (1–15)</th><th>30TH CUTOFF (16–END)</th><th>SELECTED TOTAL</th><th>REFERENCE ONLY</th><th></th></tr></thead><tbody>${rows}</tbody><tfoot><tr class="sheet-total-row"><th class="table-first">TOTAL ACTUAL INCOME</th><th>${money(filteredIncomes.filter((income) => income.cutoff === "15").reduce((sum, income) => sum + Number(income.amount || 0), 0))}</th><th>${money(filteredIncomes.filter((income) => income.cutoff === "30").reduce((sum, income) => sum + Number(income.amount || 0), 0))}</th><th>${money(monthTotal)}</th><th colspan="2"></th></tr></tfoot></table></div></details>
      <details class="panel table-panel salary-accordion" data-salary-accordion="entries"${salaryEntriesExpanded ? " open" : ""}><summary class="panel-header salary-accordion-header"><div><h2 class="panel-title">Salary entries</h2><div class="panel-caption">${payroll.length} cutoff entr${payroll.length === 1 ? "y" : "ies"} for ${escapeHtml(periodLabel)}</div></div></summary><div class="table-wrap"><table><thead><tr><th class="table-first">PERSON</th><th>MONTH</th><th>CUTOFF PERIOD</th><th>RECEIVED DATE</th><th>CATEGORY</th><th>REMARKS / DETAILS</th><th>AMOUNT</th><th></th></tr></thead><tbody>${payrollRows}</tbody></table></div></details>`;
  }

  function expenseYearOptions(selectedYear) {
    const firstYear = Math.min(today.getFullYear() - 5, Number(selectedYear));
    const lastYear = Math.max(today.getFullYear() + 2, Number(selectedYear));
    return Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index)
      .map((year) => `<option value="${year}" ${year === Number(selectedYear) ? "selected" : ""}>${year}</option>`)
      .join("");
  }

  function expenseMonthNumber(value) {
    const text = String(value == null ? "" : value).trim();
    if (/^(?:0?[1-9]|1[0-2])$/.test(text)) return Number(text);
    return monthNumbers[text.slice(0, 3).toUpperCase()] || 0;
  }

  function expenseTypeById(typeId) {
    return state.expenseTypes.find((expenseType) => expenseType.id === typeId);
  }

  function renderExpenses() {
    const monthOptions = Array.from({ length: 12 }, (_, index) => {
      const month = String(index + 1).padStart(2, "0");
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(today.getFullYear(), index, 1));
      return `<option value="${month}" ${month === expenseReportMonth ? "selected" : ""}>${label}</option>`;
    }).join("");
    const expenseMonth = `${expenseReportYear}-${expenseReportMonth}`;
    const expenses = state.expenses.filter((expense) => expense.month === expenseMonth)
      .sort((a, b) => (a.cutoff || "").localeCompare(b.cutoff || "") || (expenseTypeById(a.expenseTypeId)?.name || "").localeCompare(expenseTypeById(b.expenseTypeId)?.name || ""));
    const total = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
    const rows = expenses.length ? expenses.map((expense) => {
      const type = expenseTypeById(expense.expenseTypeId);
      return `<tr><td class="table-first"><strong>${escapeHtml(type?.name || "Removed expense type")}</strong></td><td>${escapeHtml(monthLabel(expense.month))}</td><td>${expense.cutoff === "15" ? "15th" : "30th"}</td><td class="amount">${money(expense.amount)}</td><td class="salary-remarks">${escapeHtml(expense.remarks || "—")}</td><td><button class="icon-button" data-expense-edit="${escapeHtml(expense.id)}">Edit</button><button class="icon-button" data-expense-delete="${escapeHtml(expense.id)}" aria-label="Delete expense">×</button></td></tr>`;
    }).join("") : `<tr><td colspan="6" class="empty-cell">No expenses recorded for ${escapeHtml(monthLabel(expenseMonth))}.</td></tr>`;
    const typeRows = state.expenseTypes.map((expenseType) =>
      `<tr><td class="table-first"><strong>${escapeHtml(expenseType.name)}</strong></td><td><button class="icon-button" data-expense-type-edit="${escapeHtml(expenseType.id)}">Rename</button><button class="icon-button" data-expense-type-delete="${escapeHtml(expenseType.id)}" aria-label="Delete ${escapeHtml(expenseType.name)}">×</button></td></tr>`
    ).join("");
    const actions = `<button class="button primary" data-action="add-expense">＋ Add expense</button><button class="button" type="button" data-action="select-expense-file">↑ Upload Excel / CSV</button><a class="button" download="monthly-expenses-template.csv" href="data:text/csv;charset=utf-8,Expense%20Type%2CMonth%2CYear%2CPay%20Cutoff%2CAmount%2CRemarks%0ARent%2CJanuary%2C2026%2C15%2C10000%2CMonthly%20rent">↓ Download CSV template</a><input id="expense-import-file" type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" hidden>`;
    return `${pageHeading("Monthly expenses", "Track regular and one-time expenses by month and 15th/30th cutoff.", actions)}
      ${renderExpenseImportPanel()}
      <div class="cards-grid"><div class="metric-card"><div class="metric-top"><span class="metric-label">EXPENSES THIS MONTH</span><span class="metric-icon amber">−</span></div><div class="metric-value">${money(total)}</div><div class="metric-foot">${escapeHtml(monthLabel(expenseMonth))} · ${expenses.length} entr${expenses.length === 1 ? "y" : "ies"}</div></div></div>
      <div class="period-controls salary-period-controls"><label class="form-field"><span>Month</span><select id="expense-report-month" aria-label="Filter expenses by month">${monthOptions}</select></label><label class="form-field"><span>Year</span><select id="expense-report-year" aria-label="Filter expenses by year">${expenseYearOptions(expenseReportYear)}</select></label></div>
      <section class="panel table-panel"><div class="panel-header"><div><h2 class="panel-title">Expenses · ${escapeHtml(monthLabel(expenseMonth))}</h2><div class="panel-caption">${expenses.length} entr${expenses.length === 1 ? "y" : "ies"} · Total ${money(total)}</div></div></div><div class="table-wrap"><table><thead><tr><th class="table-first">EXPENSE TYPE</th><th>MONTH</th><th>PAY CUTOFF</th><th>AMOUNT</th><th>REMARKS</th><th></th></tr></thead><tbody>${rows}</tbody><tfoot><tr class="sheet-total-row"><th class="table-first" colspan="3">MONTH TOTAL</th><th class="amount">${money(total)}</th><th colspan="2"></th></tr></tfoot></table></div></section>
      <section class="panel table-panel"><div class="panel-header"><div><h2 class="panel-title">Expense types</h2><div class="panel-caption">Maintain the names available when recording expenses.</div></div><button class="button small" data-action="add-expense-type">＋ Add type</button></div><div class="table-wrap"><table><thead><tr><th class="table-first">TYPE NAME</th><th></th></tr></thead><tbody>${typeRows}</tbody></table></div></section>`;
  }

  function renderExpenseImportPanel() {
    if (!expenseImportState) return "";
    const invalidRows = expenseImportState.rows.filter((row) => row.errors.length).length;
    const rows = expenseImportState.rows.map((row) => {
      const status = row.errors.length
        ? `<span class="import-error">${escapeHtml(row.errors.join("; "))}</span>`
        : '<span class="status-pill">Ready</span>';
      return `<tr><td>${row.rowNumber}</td><td>${escapeHtml(row.expenseTypeName || row.expenseTypeRaw)}</td><td>${escapeHtml(row.monthName || row.monthRaw)}</td><td>${escapeHtml(row.year || row.yearRaw)}</td><td>${row.cutoff ? `${row.cutoff}th` : escapeHtml(row.cutoffRaw)}</td><td class="amount">${Number.isFinite(row.amount) ? money(row.amount) : escapeHtml(row.amountRaw)}</td><td class="salary-remarks">${escapeHtml(row.remarks)}</td><td>${status}</td></tr>`;
    }).join("");
    const actions = `${expenseImportState.rows.length || expenseImportState.error ? '<button class="button" type="button" data-action="cancel-expense-import">Cancel</button>' : ""}${expenseImportState.rows.length ? `<button class="button primary" type="button" data-action="commit-expense-import"${invalidRows || expenseImportState.busy ? " disabled" : ""}>Import ${expenseImportState.rows.length - invalidRows} entr${expenseImportState.rows.length - invalidRows === 1 ? "y" : "ies"}</button>` : ""}`;
    return `<section class="panel salary-import-panel"><div class="panel-header"><div><h2 class="panel-title">Expense import preview</h2><div class="panel-caption">${escapeHtml(expenseImportState.fileName)} · ${expenseImportState.rows.length} data row${expenseImportState.rows.length === 1 ? "" : "s"}${invalidRows ? ` · ${invalidRows} need correction` : ""}</div></div><div class="heading-actions">${actions}</div></div>${expenseImportState.error ? `<div class="import-error" role="alert">${escapeHtml(expenseImportState.error)}</div>` : ""}${expenseImportState.busy ? '<div class="import-status">Reading expense workbook…</div>' : ""}${rows ? `<div class="table-wrap"><table><thead><tr><th>ROW</th><th>EXPENSE TYPE</th><th>MONTH</th><th>YEAR</th><th>CUTOFF</th><th>AMOUNT</th><th>REMARKS</th><th>STATUS</th></tr></thead><tbody>${rows}</tbody></table></div><div class="report-note">Rows with errors must be corrected and uploaded again. Nothing is saved until you choose Import.</div>` : ""}</section>`;
  }

  function openExpenseForm(record) {
    const editing = Boolean(record);
    const currentDate = new Date();
    const month = record?.month ? Number(record.month.slice(5, 7)) : currentDate.getMonth() + 1;
    const year = record?.month ? Number(record.month.slice(0, 4)) : currentDate.getFullYear();
    const monthOptions = Array.from({ length: 12 }, (_, index) => {
      const value = index + 1;
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(year, index, 1));
      return `<option value="${value}" ${value === month ? "selected" : ""}>${label}</option>`;
    }).join("");
    const fields = `<div class="form-field full"><label for="expenseTypeId">Expense type *</label><select id="expenseTypeId" name="expenseTypeId" required>${state.expenseTypes.map((type) => `<option value="${escapeHtml(type.id)}" ${type.id === record?.expenseTypeId ? "selected" : ""}>${escapeHtml(type.name)}</option>`).join("")}</select></div>
      <div class="form-field"><label for="expenseMonth">Month *</label><select id="expenseMonth" name="monthNumber" required>${monthOptions}</select></div>
      <div class="form-field"><label for="expenseYear">Year *</label><select id="expenseYear" name="year" required>${expenseYearOptions(year)}</select></div>
      <div class="form-field"><label for="expenseCutoff">Pay cutoff *</label><select id="expenseCutoff" name="cutoff" required><option value="15" ${record?.cutoff !== "30" ? "selected" : ""}>15th</option><option value="30" ${record?.cutoff === "30" ? "selected" : ""}>30th</option></select></div>
      <div class="form-field"><label for="expenseAmount">Amount *</label><input id="expenseAmount" name="amount" type="number" min="0" step="0.01" required value="${escapeHtml(record?.amount ?? "")}" placeholder="0.00"></div>
      <div class="form-field full"><label for="expenseRemarks">Remarks</label><textarea id="expenseRemarks" name="remarks" rows="3" maxlength="500" placeholder="Optional details">${escapeHtml(record?.remarks || "")}</textarea></div>`;
    openSimpleModal(editing ? "Edit expense" : "Add monthly expense", "Enter an expense for the selected month and payroll cutoff.", fields, editing ? "Save expense" : "Add expense", (data) => {
      const monthValue = Number(data.monthNumber);
      const yearValue = Number(data.year);
      const amount = Number(data.amount);
      if (!expenseTypeById(data.expenseTypeId) || !Number.isInteger(monthValue) || monthValue < 1 || monthValue > 12
        || !Number.isInteger(yearValue) || yearValue < 1900 || yearValue > 9999
        || !["15", "30"].includes(data.cutoff) || !Number.isFinite(amount) || amount < 0) {
        toast("Check the expense type, month, year, cutoff and amount.", true);
        return false;
      }
      const expenseData = {
        expenseTypeId: data.expenseTypeId,
        month: `${yearValue}-${String(monthValue).padStart(2, "0")}`,
        cutoff: data.cutoff,
        amount,
        remarks: String(data.remarks || "").trim()
      };
      if (editing) state.expenses = state.expenses.map((expense) => expense.id === record.id ? { ...expense, ...expenseData } : expense);
      else state.expenses.push({ id: id(), ...expenseData });
      if (!saveState()) return false;
      closeModal();
      render();
      toast(`Expense ${editing ? "updated" : "added"}.`);
      return true;
    });
  }

  function openExpenseTypeForm(record) {
    const editing = Boolean(record);
    const fields = `<div class="form-field full"><label for="expenseTypeName">Expense type name *</label><input id="expenseTypeName" name="name" required maxlength="60" value="${escapeHtml(record?.name || "")}" placeholder="e.g. Rent"></div>`;
    openSimpleModal(editing ? "Rename expense type" : "Add expense type", "Manage the type names available for monthly expenses.", fields, editing ? "Save name" : "Add type", (data) => {
      const name = String(data.name || "").trim();
      if (!name) {
        toast("Enter an expense type name.", true);
        return false;
      }
      if (state.expenseTypes.some((type) => type.id !== (record?.id || "") && type.name.toLowerCase() === name.toLowerCase())) {
        toast("That expense type already exists.", true);
        return false;
      }
      if (editing) state.expenseTypes = state.expenseTypes.map((type) => type.id === record.id ? { ...type, name } : type);
      else state.expenseTypes.push({ id: id(), name });
      if (!saveState()) return false;
      closeModal();
      render();
      toast(`Expense type ${editing ? "renamed" : "added"}.`);
      return true;
    });
  }

  function openSimpleModal(title, intro, fields, submitLabel, onSubmit) {
    const modalRoot = document.getElementById("modal-root");
    modalRoot.innerHTML = `<div class="modal-backdrop" data-close-modal><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><div><h2 id="modal-title">${escapeHtml(title)}</h2><p>${escapeHtml(intro)}</p></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div><form class="modal-form" id="simple-record-form"><div class="form-grid">${fields}</div><div class="form-actions"><span></span><div class="form-actions-right"><button type="button" class="button" data-close-modal>Cancel</button><button type="submit" class="button primary">${escapeHtml(submitLabel)}</button></div></div></form></section></div>`;
    modalRoot.querySelector(".modal-backdrop").addEventListener("click", (event) => {
      if (event.target.hasAttribute("data-close-modal")) closeModal();
    });
    modalRoot.querySelector("#simple-record-form").addEventListener("submit", (event) => {
      event.preventDefault();
      if (!event.currentTarget.reportValidity()) return;
      const data = Object.fromEntries(new FormData(event.currentTarget).entries());
      onSubmit(data);
    });
    modalRoot.querySelector("input, select, textarea")?.focus();
  }

  function deleteExpense(expenseId) {
    const expense = state.expenses.find((item) => item.id === expenseId);
    if (!expense || !window.confirm(`Delete this ${expenseTypeById(expense.expenseTypeId)?.name || "expense"} entry?`)) return;
    state.expenses = state.expenses.filter((item) => item.id !== expenseId);
    if (!saveState()) return;
    render();
    toast("Expense deleted.");
  }

  function deleteExpenseType(typeId) {
    const expenseType = expenseTypeById(typeId);
    if (!expenseType) return;
    if (state.expenseTypes.length <= 1) return toast("Keep at least one expense type.", true);
    if (state.expenses.some((expense) => expense.expenseTypeId === typeId)) {
      return toast("This type is used by saved expenses. Rename it instead, or delete those expenses first.", true);
    }
    if (!window.confirm(`Delete the expense type "${expenseType.name}"?`)) return;
    state.expenseTypes = state.expenseTypes.filter((type) => type.id !== typeId);
    if (!saveState()) return;
    render();
    toast("Expense type deleted.");
  }

  async function processExpenseUpload(file) {
    if (!file) return;
    expenseImportState = { fileName: file.name, rows: [], error: "", busy: true };
    render();
    try {
      if (!/\.(xlsx|xls|csv)$/i.test(file.name)) throw new Error("Choose an Excel workbook or CSV file.");
      if (file.size > 20 * 1024 * 1024) throw new Error("Please choose a file smaller than 20 MB.");
      const xlsx = await loadScript(XLSX_CDN, "XLSX");
      const workbook = xlsx.read(await file.arrayBuffer(), { type: "array", cellDates: true, raw: true });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error("The workbook has no worksheets.");
      const values = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: "" });
      if (!values.length) throw new Error("The first worksheet is empty.");
      const headers = values[0].map((value) => String(value == null ? "" : value).trim().toLowerCase().replace(/[^a-z0-9]/g, ""));
      const findColumn = (...names) => headers.findIndex((header) => names.includes(header));
      const columns = {
        type: findColumn("expensetype", "expensecategory", "type", "category", "categoryname"),
        month: findColumn("month", "expensemonth", "salarymonth"),
        year: findColumn("year", "expenseyear", "salaryyear"),
        cutoff: findColumn("paycutoff", "payrollcutoff", "cutoff", "cutoffperiod"),
        amount: findColumn("amount", "expenseamount"),
        remarks: findColumn("remarks", "details", "notes")
      };
      const required = ["type", "month", "year", "cutoff", "amount"];
      const missing = required.filter((key) => columns[key] < 0);
      if (missing.length) {
        const labels = { type: "Expense Type", month: "Month", year: "Year", cutoff: "Pay Cutoff", amount: "Amount" };
        throw new Error(`Missing required columns: ${missing.map((key) => labels[key]).join(", ")}.`);
      }
      const dataRows = values.slice(1).map((cells, index) => ({ cells, rowNumber: index + 2 }))
        .filter(({ cells }) => cells.some((value) => String(value == null ? "" : value).trim() !== ""));
      if (!dataRows.length) throw new Error("No expense data rows were found in the first worksheet.");
      const getCell = (cells, column) => column < 0 ? "" : cells[column];
      expenseImportState.rows = dataRows.map(({ cells, rowNumber }) => {
        const expenseTypeRaw = String(getCell(cells, columns.type) || "").trim();
        const matchedType = state.expenseTypes.find((type) => type.name.toLowerCase() === expenseTypeRaw.toLowerCase());
        const monthRaw = getCell(cells, columns.month);
        const month = expenseMonthNumber(monthRaw);
        const yearRaw = getCell(cells, columns.year);
        const yearText = String(yearRaw == null ? "" : yearRaw).trim();
        const year = /^\d{4}$/.test(yearText) ? Number(yearText) : 0;
        const cutoffRaw = getCell(cells, columns.cutoff);
        const cutoff = salaryCutoffFromCell(cutoffRaw);
        const amountRaw = getCell(cells, columns.amount);
        const amount = spreadsheetAmount(amountRaw);
        const remarks = String(getCell(cells, columns.remarks) || "").trim();
        const errors = [];
        if (!matchedType) errors.push(expenseTypeRaw ? "Expense type not found; add it under Expense types first" : "Expense type is required");
        if (!month) errors.push("Month is invalid");
        if (!year || year < 1900) errors.push("Year must be four digits");
        if (!cutoff) errors.push("Pay Cutoff must be 15 or 30");
        if (!String(amountRaw == null ? "" : amountRaw).trim() || !Number.isFinite(amount) || amount < 0) errors.push("Amount must be zero or greater");
        if (remarks.length > 500) errors.push("Remarks may not exceed 500 characters");
        return {
          rowNumber, expenseTypeRaw, expenseTypeId: matchedType?.id || "",
          expenseTypeName: matchedType?.name || "", monthRaw,
          month: month ? `${year || 2000}-${String(month).padStart(2, "0")}` : "",
          monthName: month ? new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(2000, month - 1, 1)) : "",
          year, yearRaw, cutoffRaw, cutoff, amountRaw, amount, remarks, errors
        };
      });
      expenseImportState.error = "";
    } catch (error) {
      console.error("Expense workbook upload failed.", error);
      expenseImportState.rows = [];
      expenseImportState.error = error instanceof Error ? error.message : "Could not read the expense workbook.";
    } finally {
      expenseImportState.busy = false;
      render();
      const fileInput = document.getElementById("expense-import-file");
      if (fileInput) fileInput.value = "";
    }
  }

  function commitExpenseUpload() {
    if (!expenseImportState || expenseImportState.busy || !expenseImportState.rows.length) return;
    if (expenseImportState.rows.some((row) => row.errors.length)) {
      toast("Correct all invalid rows before importing.", true);
      return;
    }
    state.expenses.push(...expenseImportState.rows.map((row) => ({
      id: id(),
      expenseTypeId: row.expenseTypeId,
      month: row.month,
      cutoff: row.cutoff,
      amount: row.amount,
      remarks: row.remarks
    })));
    if (!saveState()) return;
    const count = expenseImportState.rows.length;
    expenseImportState = null;
    render();
    toast(`${count} expense entr${count === 1 ? "y" : "ies"} imported.`);
  }

  function renderSalaryImportPanel() {
    if (!salaryImportState) return "";
    const invalidRows = salaryImportState.rows.filter((row) => row.errors.length).length;
    const validRows = salaryImportState.rows.length - invalidRows;
    const rows = salaryImportState.rows.map((row) => {
      const person = personById(row.personId);
      const status = row.errors.length
        ? `<span class="import-error">${escapeHtml(row.errors.join("; "))}</span>`
        : '<span class="status-pill">Ready</span>';
      const amount = Number.isFinite(row.amount) ? money(row.amount) : escapeHtml(row.amountRaw);
      return `<tr><td>${row.rowNumber}</td><td>${escapeHtml(person ? person.name : row.personName)}</td><td>${escapeHtml(row.month || row.monthRaw)}</td><td>${row.cutoff ? `${row.cutoff}th` : escapeHtml(row.cutoffRaw)}</td><td>${escapeHtml(row.category ? salaryCategoryLabel(row.category) : row.categoryRaw || "Regular salary")}</td><td>${escapeHtml(row.payDate || row.payDateRaw)}</td><td class="amount">${amount}</td><td class="salary-remarks">${escapeHtml(row.remarks)}</td><td>${status}</td></tr>`;
    }).join("");
    const actions = `${salaryImportState.rows.length || salaryImportState.error ? '<button class="button" type="button" data-action="cancel-salary-import">Cancel</button>' : ""}${salaryImportState.rows.length ? `<button class="button primary" type="button" data-action="commit-salary-import"${invalidRows || salaryImportState.busy ? " disabled" : ""}>Import ${validRows} entr${validRows === 1 ? "y" : "ies"}</button>` : ""}`;
    return `<section class="panel salary-import-panel"><div class="panel-header"><div><h2 class="panel-title">Salary import preview</h2><div class="panel-caption">${escapeHtml(salaryImportState.fileName)} · ${salaryImportState.rows.length} data row${salaryImportState.rows.length === 1 ? "" : "s"}${invalidRows ? ` · ${invalidRows} need${invalidRows === 1 ? "s" : ""} correction` : ""}</div></div><div class="heading-actions">${actions}</div></div>${salaryImportState.error ? `<div class="import-error" role="alert">${escapeHtml(salaryImportState.error)}</div>` : ""}${salaryImportState.busy ? '<div class="import-status">Reading Excel workbook…</div>' : ""}${salaryImportState.rows.length ? `<div class="table-wrap"><table><thead><tr><th>ROW</th><th>PERSON</th><th>MONTH</th><th>CUTOFF</th><th>CATEGORY</th><th>RECEIVED DATE</th><th>AMOUNT</th><th>REMARKS / DETAILS</th><th>STATUS</th></tr></thead><tbody>${rows}</tbody></table></div><div class="report-note">Rows with errors must be fixed in the workbook and uploaded again. No entries are saved until you choose Import.</div>` : ""}</section>`;
  }

  function optionList(items, selectedId, emptyText) {
    const options = items.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === selectedId ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("");
    return `<option value="">${emptyText}</option>${options}`;
  }

  function defaultDueDate(card) {
    if (card?.dueDaysAfterStatement !== undefined && Number(card.statementDay)) {
      return nextCardDueDate(card);
    }
    const date = new Date();
    let year = date.getFullYear();
    let month = date.getMonth();
    const statementDay = Number(card?.statementDay || 0);
    const dueDay = Number(card?.dueDay || 0);
    if (statementDay && date.getDate() > statementDay) month += 1;
    if (dueDay && dueDay <= statementDay) month += 1;
    const lastDay = new Date(year, month + 1, 0).getDate();
    const dueDate = dueDateForMonth(card, year, month);
    if (dueDate) return dueDate;
    return `${new Date(year, month, 1).getFullYear()}-${String(new Date(year, month, 1).getMonth() + 1).padStart(2, "0")}-${String(Math.min(dueDay || date.getDate(), lastDay)).padStart(2, "0")}`;
  }

  function cutoffDate(month, cutoff) {
    const [year, monthNumber] = String(month || currentMonth).split("-").map(Number);
    const day = cutoff === "15" ? 15 : new Date(year, monthNumber, 0).getDate();
    return `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function openForm(kind, record) {
    const editing = Boolean(record);
    const storedPersonExists = state.people.some((person) => person.id === salaryFormPersonId);
    const salaryPersonSelection = record?.personId || (storedPersonExists ? salaryFormPersonId : "");
    const salaryMonthSelection = record?.month || salaryFormMonth;
    const salaryCategorySelection = record?.category || "regular";
    const salaryCutoffSelection = record?.cutoff || availableIncomeCutoff(
      salaryPersonSelection, salaryMonthSelection, salaryCategorySelection, "15"
    );
    const forms = {
      card: {
        title: editing ? "Edit card" : "Add a credit card",
        intro: "Keep your billing details organized. Card numbers are never needed.",
        fields: `<div class="form-field"><label for="sortNo">Sort no. *</label><input id="sortNo" name="sortNo" type="number" required min="1" step="1" value="${escapeHtml(record?.sortNo ?? nextCardSortNo())}"><small class="form-help">Cards are shown in ascending sort number.</small></div>
          <div class="form-field"><label for="name">Card nickname *</label><input id="name" name="name" required maxlength="60" placeholder="e.g. Everyday rewards" value="${escapeHtml(record?.name || "")}"></div>
          <div class="form-field"><label for="bank">Bank or issuer *</label><input id="bank" name="bank" required maxlength="60" placeholder="e.g. North Bank" value="${escapeHtml(record?.bank || "")}"></div>
          <div class="form-field"><label for="last4">Last 4 digits</label><input id="last4" name="last4" inputmode="numeric" pattern="[0-9]{0,4}" maxlength="4" placeholder="0000" value="${escapeHtml(record?.last4 || "")}"></div>
          <div class="form-field"><label for="limit">Credit limit</label><input id="limit" name="limit" type="number" min="0" step="0.01" value="${escapeHtml(record?.limit || "")}" placeholder="0.00"></div>
          <div class="form-field"><label for="paymentDay">Payment day *</label><select id="paymentDay" name="paymentDay" required><option value="" ${record?.paymentDay ? "" : "selected"} disabled>Select a payroll day</option><option value="15" ${String(record?.paymentDay) === "15" ? "selected" : ""}>15th</option><option value="30" ${String(record?.paymentDay) === "30" ? "selected" : ""}>30th</option></select><small class="form-help">A payroll reminder tag only; this does not schedule or record a payment.</small></div>
          <div class="form-field"><label for="statementDay">Statement day *</label><input id="statementDay" name="statementDay" type="number" required min="1" max="31" value="${escapeHtml(record?.statementDay || "")}" placeholder="1–31"></div>
          <div class="form-field"><label for="dueDaysAfterStatement">Payment due after statement (days) *</label><input id="dueDaysAfterStatement" name="dueDaysAfterStatement" type="number" required min="0" max="90" value="${escapeHtml(estimatedDaysAfterStatement(record) ?? "")}" placeholder="e.g. 20"><small class="calculated-due-preview" id="calculated-due-preview">${escapeHtml(cardDuePreviewText(record?.statementDay, estimatedDaysAfterStatement(record)))}</small></div>
          <div class="form-field full"><div class="form-help">The payment due date is calculated from the statement date plus these days. It can fall in the following month; the card list shows the next calculated due date.</div></div>`,
        submit: editing ? "Save changes" : "Add card"
      },
      person: {
        title: editing ? "Edit person" : "Add a person",
        intro: "Track salary entries by month. A usual salary is an optional reference only.",
        fields: `<div class="form-field full"><label for="name">Name *</label><input id="name" name="name" required maxlength="80" placeholder="e.g. Alex Morgan" value="${escapeHtml(record?.name || "")}"></div>
          <div class="form-field full"><label for="salary">Usual monthly salary (optional reference)</label><input id="salary" name="salary" type="number" min="0" step="0.01" placeholder="Not used for monthly totals" value="${escapeHtml(record?.salary || "")}"></div>
          <div class="form-field full"><label for="note">Note (optional)</label><input id="note" name="note" maxlength="100" placeholder="e.g. Primary income" value="${escapeHtml(record?.note || "")}"></div>`,
        submit: editing ? "Save changes" : "Add person"
      },
      income: {
        title: editing ? "Edit salary entry" : "Record salary",
        intro: "Record a salary payment, bonus, adjustment or other income item.",
        fields: `<div class="form-field full"><label for="personId">Person *</label><select id="personId" name="personId" required>${optionList(state.people, salaryPersonSelection, "Select a person")}</select></div>
          <div class="form-field"><label for="month">Salary month *</label><input id="month" name="month" type="month" required value="${escapeHtml(salaryMonthSelection)}"></div>
          <div class="form-field"><label for="cutoff">Pay cutoff *</label><select id="cutoff" name="cutoff" required><option value="15" ${salaryCutoffSelection === "15" ? "selected" : ""}>15th cutoff (1st–15th)</option><option value="30" ${salaryCutoffSelection === "30" ? "selected" : ""}>30th cutoff (16th–end)</option></select></div>
          <div class="form-field"><label for="amount">Salary amount *</label><input id="amount" name="amount" type="number" required min="0" step="0.01" placeholder="0.00" value="${escapeHtml(record?.amount ?? "")}"></div>
          <div class="form-field"><label for="payDate">Received date</label><input id="payDate" name="payDate" type="date" value="${escapeHtml(record?.payDate || cutoffDate(record?.month || periodMonth, record?.cutoff || "15"))}"></div>
          <div class="form-field"><label for="category">Category *</label><select id="category" name="category" required>
            <option value="regular" ${salaryCategorySelection === "regular" ? "selected" : ""}>Regular salary</option>
            <option value="bonus" ${salaryCategorySelection === "bonus" ? "selected" : ""}>Bonus</option>
            <option value="adjustment" ${salaryCategorySelection === "adjustment" ? "selected" : ""}>Adjustment</option>
            <option value="13th-month" ${salaryCategorySelection === "13th-month" ? "selected" : ""}>13th month</option>
            <option value="other" ${salaryCategorySelection === "other" ? "selected" : ""}>Other</option>
          </select></div>
          <div class="form-field full"><label for="remarks">Remarks / other details (optional)</label><textarea id="remarks" name="remarks" rows="3" maxlength="500" placeholder="Add context for this salary entry">${escapeHtml(record?.remarks || "")}</textarea></div>
          <div class="form-field full"><div class="form-help">The 30th cutoff covers the 16th through the last day of the month (including February 28/29). You can add multiple entries for the same cutoff.</div></div>`,
        submit: editing ? "Save changes" : "Record salary"
      },
      transaction: {
        title: editing ? "Edit transaction" : "Add a transaction",
        intro: "Enter the charge amount and its purchase, statement and due dates.",
        fields: `<div class="form-field full"><label for="description">Description *</label><input id="description" name="description" required maxlength="100" placeholder="e.g. Groceries" value="${escapeHtml(record?.description || "")}"></div>
          <div class="form-field"><label for="cardId">Credit card *</label><select id="cardId" name="cardId" required>${optionList(state.cards, record?.cardId || "", "Select a card")}</select></div>
          <div class="form-field"><label for="personId">Paid by</label><select id="personId" name="personId">${optionList(state.people, record?.personId || "", "Select person (optional)")}</select></div>
          <div class="form-field"><label for="amount">Amount *</label><input id="amount" name="amount" type="number" required min="0.01" step="0.01" placeholder="0.00" value="${escapeHtml(record?.amount || "")}"></div>
          <div class="form-field"><label for="purchaseDate">Sale / purchase date *</label><input id="purchaseDate" name="purchaseDate" type="date" required value="${escapeHtml(record?.purchaseDate || today.toISOString().slice(0, 10))}"></div>
          <div class="form-field"><label for="postDate">Post date</label><input id="postDate" name="postDate" type="date" value="${escapeHtml(record?.postDate || "")}"></div>
          <div class="form-field"><label for="statementDate">Statement date</label><input id="statementDate" name="statementDate" type="date" value="${escapeHtml(record?.statementDate || today.toISOString().slice(0, 10))}"></div>
          <div class="form-field"><label for="dueDate">Payment due date</label><input id="dueDate" name="dueDate" type="date" value="${escapeHtml(record?.dueDate || "")}"></div>
          <div class="form-field full"><div class="form-help">Date-based reports use these dates to include the charge in the selected month.</div></div>`,
        submit: editing ? "Save changes" : "Add transaction"
      },
      payment: {
        title: editing ? "Edit payment" : "Record a payment",
        intro: "Payments are subtracted from the selected card's outstanding balance.",
        fields: `<div class="form-field full"><label for="cardId">Credit card *</label><select id="cardId" name="cardId" required>${optionList(state.cards, record?.cardId || "", "Select a card")}</select></div>
          <div class="form-field full"><label for="personId">Paid by</label><select id="personId" name="personId">${optionList(state.people, record?.personId || "", "Select person (optional)")}</select></div>
          <div class="form-field"><label for="amount">Payment amount *</label><input id="amount" name="amount" type="number" required min="0.01" step="0.01" placeholder="0.00" value="${escapeHtml(record?.amount || "")}"></div>
          <div class="form-field"><label for="paymentDate">Payment date *</label><input id="paymentDate" name="paymentDate" type="date" required value="${escapeHtml(record?.paymentDate || today.toISOString().slice(0, 10))}"></div>
          <div class="form-field full"><label for="reference">Note (optional)</label><input id="reference" name="reference" maxlength="80" placeholder="e.g. Minimum payment" value="${escapeHtml(record?.reference || "")}"></div>`,
        submit: editing ? "Save changes" : "Record payment"
      }
    };
    const config = forms[kind];
    if (!config) return;
    const modalRoot = document.getElementById("modal-root");
    modalRoot.innerHTML = `<div class="modal-backdrop" data-close-modal><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><div><h2 id="modal-title">${config.title}</h2><p>${config.intro}</p></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div><form class="modal-form" id="record-form"><div class="form-grid">${config.fields}</div><div class="form-actions">${editing ? `<button type="button" class="delete-button" data-delete="${kind}" data-id="${escapeHtml(record.id)}">Delete ${kind}</button>` : "<span></span>"}<div class="form-actions-right"><button type="button" class="button" data-close-modal>Cancel</button><button type="submit" class="button primary">${config.submit}</button></div></div></form></section></div>`;
    modalRoot.querySelector(".modal-backdrop").addEventListener("click", (event) => {
      if (event.target.hasAttribute("data-close-modal")) closeModal();
    });
    const modalDelete = modalRoot.querySelector("[data-delete]");
    if (modalDelete) modalDelete.addEventListener("click", () => deleteRecord(kind, record.id));
    if (kind === "card") {
      const updateDuePreview = () => {
        const preview = modalRoot.querySelector("#calculated-due-preview");
        if (preview) preview.textContent = cardDuePreviewText(
          modalRoot.querySelector("#statementDay")?.value,
          modalRoot.querySelector("#dueDaysAfterStatement")?.value
        );
      };
      modalRoot.querySelector("#statementDay").addEventListener("input", updateDuePreview);
      modalRoot.querySelector("#dueDaysAfterStatement").addEventListener("input", updateDuePreview);
    }
    modalRoot.querySelector("#record-form").addEventListener("submit", (event) => {
      event.preventDefault();
      if (!event.currentTarget.reportValidity()) return;
      const formData = new FormData(event.currentTarget);
      const data = Object.fromEntries(formData.entries());
      for (const key of ["amount", "salary", "limit", "statementDay", "dueDay", "dueDaysAfterStatement", "sortNo"]) {
        if (data[key] !== undefined) data[key] = Number(data[key]) || 0;
      }
      if (kind === "card") {
        const previewDueDate = nextCardDueDate({
          statementDay: data.statementDay,
          dueDaysAfterStatement: data.dueDaysAfterStatement
        });
        data.dueDay = previewDueDate ? Number(previewDueDate.slice(8, 10)) : (record?.dueDay || 0);
      }
      const collection = kind === "card" ? "cards" : kind === "person" ? "people" : kind === "transaction" ? "transactions" : kind === "income" ? "incomes" : "payments";
      if (kind === "income") {
        salaryFormPersonId = data.personId;
        salaryFormMonth = data.month;
        sessionStorage.setItem("ledgerly.salary-form-person", salaryFormPersonId);
        sessionStorage.setItem("ledgerly.salary-form-month", salaryFormMonth);
        const duplicate = state.incomes.some((income) =>
          income.id !== (record?.id || "") && incomeEntryKey(income) === incomeEntryKey(data));
        if (duplicate) {
          const cutoffLabel = data.cutoff === "15" ? "15th" : "30th";
          toast(`A ${salaryCategoryLabel(data.category)} entry already exists for this person in ${monthLabel(data.month)} with the ${cutoffLabel} cutoff. Please select a different pay cutoff period.`, true);
          return;
        }
        if (!data.payDate) data.payDate = cutoffDate(data.month, data.cutoff);
      }
      if (editing) {
        state[collection] = state[collection].map((item) => item.id === record.id ? { ...item, ...data } : item);
      } else {
        state[collection].push({ id: id(), ...data });
      }
      if (!saveState()) return;
      closeModal();
      render();
      toast(`${kind.charAt(0).toUpperCase()}${kind.slice(1)} ${editing ? "updated" : "added"}.`);
    });
    if (kind === "transaction" && !record) {
      const cardSelect = modalRoot.querySelector("#cardId");
      cardSelect.addEventListener("change", () => {
        const card = cardById(cardSelect.value);
        const due = modalRoot.querySelector("#dueDate");
        if (card && due && !due.value) due.value = defaultDueDate(card);
      });
      if (cardSelect.value) modalRoot.querySelector("#dueDate").value = defaultDueDate(cardById(cardSelect.value));
    }
    if (kind === "income") {
      const personInput = modalRoot.querySelector("#personId");
      const monthInput = modalRoot.querySelector("#month");
      const cutoffInput = modalRoot.querySelector("#cutoff");
      const categoryInput = modalRoot.querySelector("#category");
      const payDateInput = modalRoot.querySelector("#payDate");
      const updateCutoffDate = () => {
        if (!record) payDateInput.value = cutoffDate(monthInput.value, cutoffInput.value);
      };
      const updateAvailableCutoff = (preferredCutoff = "15") => {
        cutoffInput.value = availableIncomeCutoff(
          personInput.value, monthInput.value, categoryInput.value, preferredCutoff, record?.id || ""
        );
        updateCutoffDate();
      };
      personInput.addEventListener("change", () => {
        salaryFormPersonId = personInput.value;
        sessionStorage.setItem("ledgerly.salary-form-person", salaryFormPersonId);
        updateAvailableCutoff();
      });
      monthInput.addEventListener("change", () => {
        salaryFormMonth = monthInput.value;
        sessionStorage.setItem("ledgerly.salary-form-month", salaryFormMonth);
        updateAvailableCutoff();
      });
      categoryInput.addEventListener("change", () => updateAvailableCutoff());
      cutoffInput.addEventListener("change", () => updateAvailableCutoff(cutoffInput.value));
    }
    const firstInput = modalRoot.querySelector("input, select");
    if (firstInput) firstInput.focus();
  }

  function closeModal() {
    document.getElementById("modal-root").innerHTML = "";
  }

  function deleteRecord(kind, recordId) {
    const collection = kind === "card" ? "cards" : kind === "person" ? "people" : kind === "transaction" ? "transactions" : kind === "income" ? "incomes" : "payments";
    const item = state[collection].find((record) => record.id === recordId);
    if (!item) return;
    const description = kind === "card" ? item.name : kind === "person" ? item.name : kind === "transaction" ? item.description : kind === "income" ? `salary entry for ${personById(item.personId)?.name || "person"}` : item.reference || "this payment";
    if (!window.confirm(`Delete ${description}?${kind === "card" ? " Existing transactions and payments will remain in your history." : ""}`)) return;
    state[collection] = state[collection].filter((record) => record.id !== recordId);
    if (!saveState()) return;
    closeModal();
    render();
    toast(`${kind.charAt(0).toUpperCase()}${kind.slice(1)} deleted.`);
  }

  function bindPageEvents() {
    document.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", () => {
      const action = button.dataset.action;
      if (action === "add-card") openForm("card");
      if (action === "add-person") openForm("person");
      if (action === "add-income") {
        if (!state.people.length) return toast("Add a person before recording salary.", true);
        openForm("income");
      }
      if (action === "add-transaction") {
        if (!state.cards.length) return toast("Add a credit card before entering a transaction.", true);
        openForm("transaction");
      }
      if (action === "add-payment") {
        if (!state.cards.length) return toast("Add a credit card before recording a payment.", true);
        openForm("payment");
      }
      if (action === "open-statement-import") {
        if (!state.cards.length) {
          activePage = "cards";
          render();
          toast("Add a credit card before importing a statement.", true);
          return;
        }
        importState = { fileName: "", ocrFileName: "", rows: [], error: "", progress: "", busy: false, mode: "spreadsheet", spreadsheetHeaders: [], spreadsheetData: [], spreadsheetMapping: {}, dateOrder: "MDY" };
        activePage = "import";
        render();
      }
      if (action === "commit-statement-import") commitStatementImport();
      if (action === "build-spreadsheet-preview") buildSpreadsheetPreview();
      if (action === "add-monthly-card") {
        if (!state.cards.length) {
          activePage = "cards";
          render();
          toast("Add a credit card first, then enter its monthly totals.", true);
          return;
        }
        const defaultCardId = displayedMonthlyCards()[0].id;
        const month = `${reportYear}-01`;
        const firstAmount = document.querySelector(`[data-month-edit="amountDue"][data-card-id="${defaultCardId}"][data-month="${month}"]`);
        firstAmount?.focus();
        firstAmount?.scrollIntoView({ block: "center", inline: "center" });
      }
      if (action === "export-monthly-csv") exportMonthlyCsv();
      if (action === "download-salary-template") downloadSalaryTemplate();
      if (action === "select-salary-file") document.getElementById("salary-import-file")?.click();
      if (action === "commit-salary-import") commitSalaryUpload();
      if (action === "add-expense") openExpenseForm();
      if (action === "add-expense-type") openExpenseTypeForm();
      if (action === "select-expense-file") document.getElementById("expense-import-file")?.click();
      if (action === "commit-expense-import") commitExpenseUpload();
      if (action === "cancel-expense-import") {
        expenseImportState = null;
        render();
      }
      if (action === "cancel-salary-import") {
        salaryImportState = null;
        render();
      }
    }));
    document.getElementById("page-content").querySelectorAll("[data-page]").forEach((button) => button.addEventListener("click", () => {
      if (temporarilyHiddenPages.has(button.dataset.page)) return;
      activePage = button.dataset.page;
      render();
    }));
    document.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => {
      const kind = button.dataset.edit;
      const collection = kind === "card" ? "cards" : kind === "person" ? "people" : kind === "transaction" ? "transactions" : kind === "income" ? "incomes" : "payments";
      const item = state[collection].find((record) => record.id === button.dataset.id);
      if (item) openForm(kind, item);
    }));
    document.querySelectorAll("[data-delete]").forEach((button) => button.addEventListener("click", () => deleteRecord(button.dataset.delete, button.dataset.id)));
    document.querySelectorAll("[data-expense-edit]").forEach((button) => button.addEventListener("click", () => {
      const expense = state.expenses.find((item) => item.id === button.dataset.expenseEdit);
      if (expense) openExpenseForm(expense);
    }));
    document.querySelectorAll("[data-expense-delete]").forEach((button) => button.addEventListener("click", () => deleteExpense(button.dataset.expenseDelete)));
    document.querySelectorAll("[data-expense-type-edit]").forEach((button) => button.addEventListener("click", () => {
      const expenseType = expenseTypeById(button.dataset.expenseTypeEdit);
      if (expenseType) openExpenseTypeForm(expenseType);
    }));
    document.querySelectorAll("[data-expense-type-delete]").forEach((button) => button.addEventListener("click", () => deleteExpenseType(button.dataset.expenseTypeDelete)));
    document.querySelectorAll("[data-month-edit]").forEach((input) => input.addEventListener("change", () => {
      saveMonthlyStatement(input.dataset.cardId, input.dataset.month, input.dataset.monthEdit, input.value);
    }));
    const statementFile = document.getElementById("statement-file");
    if (statementFile) statementFile.addEventListener("change", () => processStatementFile(statementFile.files[0]));
    const spreadsheetFile = document.getElementById("spreadsheet-file");
    if (spreadsheetFile) spreadsheetFile.addEventListener("change", () => processSpreadsheetFile(spreadsheetFile.files[0]));
    const salaryFile = document.getElementById("salary-import-file");
    if (salaryFile) salaryFile.addEventListener("change", () => processSalaryUpload(salaryFile.files[0]));
    const expenseFile = document.getElementById("expense-import-file");
    if (expenseFile) expenseFile.addEventListener("change", () => processExpenseUpload(expenseFile.files[0]));
    const expenseMonthFilter = document.getElementById("expense-report-month");
    if (expenseMonthFilter) expenseMonthFilter.addEventListener("change", () => {
      expenseReportMonth = expenseMonthFilter.value;
      render();
    });
    const expenseYearFilter = document.getElementById("expense-report-year");
    if (expenseYearFilter) expenseYearFilter.addEventListener("change", () => {
      expenseReportYear = Number(expenseYearFilter.value);
      render();
    });
    document.querySelectorAll("[data-column-map]").forEach((select) => select.addEventListener("change", () => {
      importState.spreadsheetMapping[select.dataset.columnMap] = select.value;
      importState.rows = [];
      importState.error = "";
      importState.progress = "Column mapping changed. Preview the rows to check them before importing.";
      render();
    }));
    const dateOrder = document.getElementById("import-date-order");
    if (dateOrder) dateOrder.addEventListener("change", () => {
      importState.dateOrder = dateOrder.value;
      importState.rows = [];
      importState.progress = "Date order changed. Preview the rows again to verify dates.";
      render();
    });
    const importCard = document.getElementById("import-card");
    if (importCard) importCard.addEventListener("change", () => {
      importState.cardId = importCard.value;
    });
    const importYear = document.getElementById("import-year");
    if (importYear) importYear.addEventListener("change", () => {
      importState.year = Number(importYear.value);
    });
    const importDueDate = document.getElementById("import-due-date");
    if (importDueDate) importDueDate.addEventListener("change", () => {
      importState.dueDate = importDueDate.value;
    });
    document.querySelectorAll("[data-import-field]").forEach((input) => input.addEventListener("change", () => {
      const row = importState.rows[Number(input.dataset.index)];
      if (!row) return;
      if (input.dataset.importField === "selected") row.selected = input.checked;
      else if (input.dataset.importField === "amount") row.amount = Number(input.value) || 0;
      else row[input.dataset.importField] = input.value;
    }));
    const selectAllImport = document.getElementById("select-all-import");
    if (selectAllImport) selectAllImport.addEventListener("change", () => {
      importState.rows.forEach((row) => { row.selected = selectAllImport.checked; });
      render();
    });
    const monthInputs = ["dashboard-month", "transaction-month", "payment-month"].map((elementId) => document.getElementById(elementId)).filter(Boolean);
    monthInputs.forEach((input) => input.addEventListener("change", () => {
      periodMonth = input.value;
      render();
    }));
    const basisSelect = document.getElementById("report-basis");
    if (basisSelect) basisSelect.addEventListener("change", () => {
      reportBasis = basisSelect.value;
      render();
    });
    const reportPeriod = document.getElementById("dashboard-period");
    if (reportPeriod) reportPeriod.addEventListener("change", () => {
      periodMode = reportPeriod.value;
      render();
    });
    const yearInput = document.getElementById("dashboard-year");
    if (yearInput) yearInput.addEventListener("change", () => {
      reportYear = Number(yearInput.value);
      render();
    });
    const dashboardChartCardFilter = document.getElementById("dashboard-chart-card-filter");
    if (dashboardChartCardFilter) dashboardChartCardFilter.addEventListener("change", () => {
      dashboardChartCardFilterId = dashboardChartCardFilter.value;
      if (dashboardChartCardFilterId) sessionStorage.setItem("ledgerly.dashboard-chart-card-filter", dashboardChartCardFilterId);
      else sessionStorage.removeItem("ledgerly.dashboard-chart-card-filter");
      render();
    });
    const dashboardChartSort = document.getElementById("dashboard-chart-sort");
    if (dashboardChartSort) dashboardChartSort.addEventListener("change", () => {
      dashboardChartSortBy = dashboardChartSort.value === "paid" ? "paid" : "due";
      sessionStorage.setItem("ledgerly.dashboard-chart-sort", dashboardChartSortBy);
      render();
    });
    const dashboardLineChartCardFilter = document.getElementById("dashboard-line-chart-card-filter");
    if (dashboardLineChartCardFilter) dashboardLineChartCardFilter.addEventListener("change", () => {
      dashboardLineChartCardFilterId = dashboardLineChartCardFilter.value;
      if (dashboardLineChartCardFilterId) sessionStorage.setItem("ledgerly.dashboard-line-chart-card-filter", dashboardLineChartCardFilterId);
      else sessionStorage.removeItem("ledgerly.dashboard-line-chart-card-filter");
      render();
    });
    const utilizationMonthFilter = document.getElementById("utilization-month");
    if (utilizationMonthFilter) utilizationMonthFilter.addEventListener("change", () => {
      utilizationMonth = utilizationMonthFilter.value;
      sessionStorage.setItem("ledgerly.utilization-month", utilizationMonth);
      render();
    });
    const bindSearchableFilter = (id, onSelect) => {
      const picker = document.querySelector(`[data-searchable-filter="${id}"]`);
      const search = document.getElementById(`${id}-search`);
      const options = Array.from(document.querySelectorAll(`[data-searchable-filter-option="${id}"]`));
      if (picker) picker.addEventListener("toggle", () => {
        if (picker.open) search?.focus();
      });
      if (search) search.addEventListener("input", () => {
        const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        options.forEach((option) => {
          option.hidden = !terms.every((term) => option.dataset.filterLabel.includes(term));
        });
      });
      options.forEach((option) => option.addEventListener("click", () => onSelect(option.dataset.filterValue)));
    };
    bindSearchableFilter("monthly-sheet-year", (value) => {
      reportYear = Number(value);
      render();
    });
    bindSearchableFilter("monthly-sheet-card-filter", (value) => {
      monthlyCardFilterId = value;
      if (monthlyCardFilterId) sessionStorage.setItem("ledgerly.monthly-card-filter", monthlyCardFilterId);
      else sessionStorage.removeItem("ledgerly.monthly-card-filter");
      render();
    });
    bindSearchableFilter("monthly-sheet-payroll-cutoff", (value) => {
      monthlySheetPayrollCutoff = value;
      sessionStorage.setItem("ledgerly.monthly-sheet-payroll-cutoff", monthlySheetPayrollCutoff);
      render();
    });
    bindSearchableFilter("people-income-year", (value) => {
      peopleIncomeYear = Number(value);
      sessionStorage.setItem("ledgerly.people-income-year", String(peopleIncomeYear));
      render();
    });
    bindSearchableFilter("people-income-person", (value) => {
      peopleIncomePersonId = value;
      if (peopleIncomePersonId) sessionStorage.setItem("ledgerly.people-income-person", peopleIncomePersonId);
      else sessionStorage.removeItem("ledgerly.people-income-person");
      render();
    });
    const peopleMonthSearch = document.getElementById("people-income-month-search");
    const peopleMonthPicker = document.querySelector(".people-income-month-picker");
    const peopleMonthOptions = Array.from(document.querySelectorAll(".people-income-month-picker .month-filter-option"));
    const peopleMonthApply = document.querySelector('[data-people-month-action="apply"]');
    const updatePeopleMonthApply = () => {
      if (peopleMonthApply) peopleMonthApply.disabled = !peopleMonthOptions.some((option) => option.querySelector("input").checked);
    };
    if (peopleMonthPicker) peopleMonthPicker.addEventListener("toggle", () => {
      if (peopleMonthPicker.open) peopleMonthSearch?.focus();
    });
    if (peopleMonthSearch) peopleMonthSearch.addEventListener("input", () => {
      const terms = peopleMonthSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      peopleMonthOptions.forEach((option) => {
        option.hidden = !terms.every((term) => option.dataset.peopleMonthLabel.includes(term));
      });
    });
    peopleMonthOptions.forEach((option) => option.querySelector("input").addEventListener("change", updatePeopleMonthApply));
    const selectVisiblePeopleMonths = document.querySelector('[data-people-month-action="select-visible"]');
    if (selectVisiblePeopleMonths) selectVisiblePeopleMonths.addEventListener("click", () => {
      peopleMonthOptions.filter((option) => !option.hidden).forEach((option) => { option.querySelector("input").checked = true; });
      updatePeopleMonthApply();
    });
    const clearPeopleMonths = document.querySelector('[data-people-month-action="clear"]');
    if (clearPeopleMonths) clearPeopleMonths.addEventListener("click", () => {
      peopleMonthOptions.forEach((option) => { option.querySelector("input").checked = false; });
      updatePeopleMonthApply();
    });
    if (peopleMonthApply) peopleMonthApply.addEventListener("click", () => {
      peopleIncomeMonths = peopleMonthOptions
        .filter((option) => option.querySelector("input").checked)
        .map((option) => Number(option.querySelector("input").value));
      if (!peopleIncomeMonths.length) {
        toast("Select at least one month.");
        return;
      }
      sessionStorage.setItem("ledgerly.people-income-months", peopleIncomeMonths.join(","));
      render();
    });
    updatePeopleMonthApply();
    document.querySelectorAll(".salary-accordion").forEach((accordion) => accordion.addEventListener("toggle", () => {
      const isPeopleAccordion = accordion.dataset.salaryAccordion === "people";
      if (isPeopleAccordion) salaryPeopleExpanded = accordion.open;
      else salaryEntriesExpanded = accordion.open;
      const storageKey = isPeopleAccordion ? "ledgerly.salary-people-expanded" : "ledgerly.salary-entries-expanded";
      sessionStorage.setItem(storageKey, String(accordion.open));
    }));
    const sheetTotalToggle = document.getElementById("monthly-sheet-show-selected-total");
    if (sheetTotalToggle) sheetTotalToggle.addEventListener("change", () => {
      monthlySheetShowSelectedTotal = sheetTotalToggle.checked;
      sessionStorage.setItem("ledgerly.monthly-sheet-show-selected-total", String(monthlySheetShowSelectedTotal));
      render();
    });
    const sheetMonthSearch = document.getElementById("monthly-sheet-month-search");
    const sheetMonthPicker = document.querySelector(".months-picker");
    const monthFilterOptions = Array.from(document.querySelectorAll(".months-picker .month-filter-option"));
    const applyMonthFilter = document.querySelector('[data-month-filter-action="apply"]');
    const updateApplyMonthFilter = () => {
      if (applyMonthFilter) applyMonthFilter.disabled = !monthFilterOptions.some((option) => option.querySelector("input").checked);
    };
    if (sheetMonthPicker) sheetMonthPicker.addEventListener("toggle", () => {
      if (sheetMonthPicker.open) sheetMonthSearch?.focus();
    });
    if (sheetMonthSearch) sheetMonthSearch.addEventListener("input", () => {
      const terms = sheetMonthSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      monthFilterOptions.forEach((option) => {
        option.hidden = !terms.every((term) => option.dataset.monthLabel.includes(term));
      });
    });
    monthFilterOptions.forEach((option) => option.querySelector("input").addEventListener("change", updateApplyMonthFilter));
    const selectVisibleMonths = document.querySelector('[data-month-filter-action="select-visible"]');
    if (selectVisibleMonths) selectVisibleMonths.addEventListener("click", () => {
      monthFilterOptions.filter((option) => !option.hidden).forEach((option) => { option.querySelector("input").checked = true; });
      updateApplyMonthFilter();
    });
    const clearMonths = document.querySelector('[data-month-filter-action="clear"]');
    if (clearMonths) clearMonths.addEventListener("click", () => {
      monthFilterOptions.forEach((option) => { option.querySelector("input").checked = false; });
      updateApplyMonthFilter();
    });
    if (applyMonthFilter) applyMonthFilter.addEventListener("click", () => {
      monthlySheetMonths = monthFilterOptions
        .filter((option) => option.querySelector("input").checked)
        .map((option) => Number(option.querySelector("input").value));
      if (!monthlySheetMonths.length) {
        toast("Select at least one month.");
        return;
      }
      sessionStorage.setItem("ledgerly.monthly-sheet-months", monthlySheetMonths.join(","));
      sessionStorage.removeItem("ledgerly.monthly-sheet-start-month");
      sessionStorage.removeItem("ledgerly.monthly-sheet-end-month");
      render();
      document.querySelectorAll("#page-content .sheet-scroll").forEach((scroller) => { scroller.scrollLeft = 0; });
    });
    updateApplyMonthFilter();
    const sheetViewToggle = document.getElementById("monthly-sheet-view-toggle");
    if (sheetViewToggle) sheetViewToggle.addEventListener("click", () => {
      monthlySheetViewMode = monthlySheetViewMode === "edit" ? "view" : "edit";
      sessionStorage.setItem("ledgerly.monthly-sheet-view-mode", monthlySheetViewMode);
      render();
    });
    const search = document.getElementById("transaction-search");
    if (search) search.addEventListener("input", () => {
      const start = search.selectionStart;
      transactionSearch = search.value;
      render();
      const replacement = document.getElementById("transaction-search");
      replacement.focus();
      replacement.setSelectionRange(start, start);
    });
  }

  document.querySelectorAll(".nav-link,.brand").forEach((element) => element.addEventListener("click", (event) => {
    event.preventDefault();
    const destination = element.dataset.page || "dashboard";
    if (temporarilyHiddenPages.has(destination)) return;
    activePage = destination;
    render();
  }));
  document.getElementById("currency-select").addEventListener("change", (event) => {
    state.currency = event.currentTarget.value;
    if (saveState()) render();
  });
  document.getElementById("admin-account-button").addEventListener("click", showAdminPanel);
  document.getElementById("sign-out-button").addEventListener("click", async () => {
    await saveQueue;
    try {
      await signOut(auth);
    } catch (error) {
      console.error("Could not sign out of Firebase.", error);
      toast("Could not sign out. Please try again.", true);
    }
  });
  renderAuthScreen();
  onAuthStateChanged(auth, (user) => { handleAuthChange(user); });
