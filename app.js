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
    { id: "expense-type-rent", name: "Rent", isActive: true, defaultAmount: "", defaultCutoff: "" },
    { id: "expense-type-grocery", name: "Grocery", isActive: true, defaultAmount: "", defaultCutoff: "" },
    { id: "expense-type-rice", name: "Rice", isActive: true, defaultAmount: "", defaultCutoff: "" },
    { id: "expense-type-gas", name: "Gas", isActive: true, defaultAmount: "", defaultCutoff: "" }
  ];
  const blankFinanceState = () => ({ cards: [], people: [], transactions: [], payments: [], incomes: [], monthlyStatements: [], expenses: [], expenseTypes: [], currency: "PHP" });
  const pageTitles = {
    dashboard: "Overview",
    monthly: "Monthly sheet",
    expenses: "Monthly expenses",
    "expense-types": "Expense type maintenance",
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
  const storedMonthlySheetPayrollCutoff = sessionStorage.getItem("ledgerly.monthly-sheet-payroll-cutoff") || "";
  let monthlySheetPayrollCutoff = ["all", "15", "30"].includes(storedMonthlySheetPayrollCutoff)
    ? storedMonthlySheetPayrollCutoff
    : today.getDate() <= 15 ? "15" : "30";
  const storedMonthlySheetYear = sessionStorage.getItem("ledgerly.monthly-sheet-year") || "";
  let monthlySheetYear = /^\d{4}$/.test(storedMonthlySheetYear) && Number(storedMonthlySheetYear) >= 1900
    ? Number(storedMonthlySheetYear)
    : today.getFullYear();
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
  const storedDashboardChartMonthFilter = sessionStorage.getItem("ledgerly.dashboard-chart-month-filter") || "all";
  let dashboardChartMonthFilter = /^(?:all|0[1-9]|1[0-2])$/.test(storedDashboardChartMonthFilter) ? storedDashboardChartMonthFilter : "all";
  const storedDashboardChartSort = sessionStorage.getItem("ledgerly.dashboard-chart-sort") || "due";
  let dashboardChartSortBy = ["month", "paid", "due"].includes(storedDashboardChartSort) ? storedDashboardChartSort : "due";
  const storedCreditLimitSort = sessionStorage.getItem("ledgerly.credit-limit-sort") || "sortNo";
  let creditLimitSortBy = ["sortNo", "limit", "due", "payment"].includes(storedCreditLimitSort) ? storedCreditLimitSort : "sortNo";
  let dashboardLineChartCardFilterId = sessionStorage.getItem("ledgerly.dashboard-line-chart-card-filter") || "";
  const storedOverviewYear = sessionStorage.getItem("ledgerly.overview-year") || "";
  let overviewYear = /^\d{4}$/.test(storedOverviewYear) && Number(storedOverviewYear) >= 1900
    ? Number(storedOverviewYear)
    : today.getFullYear();
  const storedOverviewMonth = sessionStorage.getItem("ledgerly.overview-month") || "";
  let overviewMonth = /^(?:0[1-9]|1[0-2])$/.test(storedOverviewMonth)
    ? storedOverviewMonth
    : String(today.getMonth() + 1).padStart(2, "0");
  let periodMonth = `${overviewYear}-${overviewMonth}`;
  let periodMode = "month";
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
  let expenseTypeImportState = null;
  let expenseTypeSearch = sessionStorage.getItem("ledgerly.expense-type-search") || "";
  const storedExpenseTypeStatus = sessionStorage.getItem("ledgerly.expense-type-status") || "all";
  let expenseTypeStatus = ["all", "active", "inactive"].includes(storedExpenseTypeStatus) ? storedExpenseTypeStatus : "all";
  const storedExpenseTypeCutoff = sessionStorage.getItem("ledgerly.expense-type-cutoff") || "all";
  let expenseTypeCutoff = ["all", "15", "30"].includes(storedExpenseTypeCutoff) ? storedExpenseTypeCutoff : "all";
  const storedExpenseTypePaymentMethod = sessionStorage.getItem("ledgerly.expense-type-payment-method") || "all";
  let expenseTypePaymentMethod = ["all", "cash", "credit-card", "none"].includes(storedExpenseTypePaymentMethod) ? storedExpenseTypePaymentMethod : "all";
  const storedExpenseTypeSortBy = sessionStorage.getItem("ledgerly.expense-type-sort-by") || "name";
  let expenseTypeSortBy = ["name", "amount", "cutoff", "paymentMethod", "status"].includes(storedExpenseTypeSortBy) ? storedExpenseTypeSortBy : "name";
  let expenseTypeSortDirection = sessionStorage.getItem("ledgerly.expense-type-sort-direction") === "desc" ? "desc" : "asc";
  let expenseTypesListExpanded = sessionStorage.getItem("ledgerly.expense-types-list-expanded") === "true";
  const storedExpenseReportMonth = sessionStorage.getItem("ledgerly.expense-report-month") || "";
  let expenseReportMonth = /^(?:0[1-9]|1[0-2])$/.test(storedExpenseReportMonth)
    ? storedExpenseReportMonth
    : String(today.getMonth() + 1).padStart(2, "0");
  const storedExpenseReportYear = sessionStorage.getItem("ledgerly.expense-report-year") || "";
  let expenseReportYear = /^\d{4}$/.test(storedExpenseReportYear) && Number(storedExpenseReportYear) >= 1900
    ? Number(storedExpenseReportYear)
    : today.getFullYear();
  const storedExpenseReportCutoff = sessionStorage.getItem("ledgerly.expense-report-cutoff") || "";
  let expenseReportCutoff = ["all", "15", "30"].includes(storedExpenseReportCutoff) ? storedExpenseReportCutoff : "all";
  const storedExpenseReportPaymentMethod = sessionStorage.getItem("ledgerly.expense-report-payment-method") || "all";
  let expenseReportPaymentMethod = ["all", "cash", "credit-card", "none"].includes(storedExpenseReportPaymentMethod)
    ? storedExpenseReportPaymentMethod : "all";
  const storedExpenseSortBy = sessionStorage.getItem("ledgerly.expense-sort-by") || "";
  let expenseSortBy = ["type", "cutoff", "amount"].includes(storedExpenseSortBy) ? storedExpenseSortBy : "cutoff";
  let expenseSortDirection = sessionStorage.getItem("ledgerly.expense-sort-direction") === "desc" ? "desc" : "asc";
  let expenseListExpanded = sessionStorage.getItem("ledgerly.expense-list-expanded") === "true";
  let overviewExpenseDashboardExpanded = sessionStorage.getItem("ledgerly.overview-expense-dashboard-expanded") === "true";
  const dashboardAccordionExpanded = {
    "due-payment": sessionStorage.getItem("ledgerly.dashboard-accordion-due-payment") === "true",
    "credit-limit": sessionStorage.getItem("ledgerly.dashboard-accordion-credit-limit") === "true",
    "line-chart": sessionStorage.getItem("ledgerly.dashboard-accordion-line-chart") === "true",
    "due-change": sessionStorage.getItem("ledgerly.dashboard-accordion-due-change") === "true"
  };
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
        ? parsed.expenseTypes.map((expenseType) => {
          const defaultAmountText = String(expenseType.defaultAmount == null ? "" : expenseType.defaultAmount).trim();
          const defaultAmount = defaultAmountText ? Number(defaultAmountText) : "";
          return {
            ...expenseType,
            name: String(expenseType.name || "").trim(),
            isActive: expenseType.isActive !== false,
            defaultAmount: Number.isFinite(defaultAmount) && defaultAmount >= 0 ? defaultAmount : "",
            defaultCutoff: ["15", "30"].includes(String(expenseType.defaultCutoff)) ? String(expenseType.defaultCutoff) : "",
            paymentMethod: ["cash", "credit-card"].includes(String(expenseType.paymentMethod)) ? String(expenseType.paymentMethod) : ""
          };
        })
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

  function cardImageSource(card) {
    const image = typeof card?.image === "string" ? card.image : "";
    return /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image) ? image : "";
  }

  function cardImageMarkup(card, className = "mini-card") {
    const image = cardImageSource(card);
    return image
      ? `<img class="${className} uploaded-card-image" src="${escapeHtml(image)}" alt="${escapeHtml(card.name)}">`
      : `<span class="${className}"></span>`;
  }

  async function resizeCardImage(file) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      throw new Error("Choose a JPEG, PNG, or WebP image.");
    }
    if (file.size > 8 * 1024 * 1024) throw new Error("Choose an image smaller than 8 MB.");
    const source = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read the selected image."));
      reader.readAsDataURL(file);
    });
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Could not open the selected image."));
      element.src = source;
    });
    if (image.width * image.height > 32000000) {
      throw new Error("Choose an image with dimensions below 32 megapixels.");
    }
    const scale = Math.min(1, 1000 / image.width, 700 / image.height);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not prepare the selected image.");
    for (const sizeScale of [1, 0.8, 0.64]) {
      canvas.width = Math.max(1, Math.round(image.width * scale * sizeScale));
      canvas.height = Math.max(1, Math.round(image.height * scale * sizeScale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.68, 0.54]) {
        const resizedImage = canvas.toDataURL("image/jpeg", quality);
        const imageSize = Math.ceil((resizedImage.length - resizedImage.indexOf(",") - 1) * 0.75);
        if (imageSize <= 450 * 1024) return resizedImage;
      }
    }
    throw new Error("This image could not be reduced enough to save. Choose a smaller image.");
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

  function dashboardMonthOptions(selectedMonth) {
    return Array.from({ length: 12 }, (_, index) => {
      const month = String(index + 1).padStart(2, "0");
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(today.getFullYear(), index, 1));
      return `<option value="${month}" ${month === selectedMonth ? "selected" : ""}>${label}</option>`;
    }).join("");
  }

  function cashflowSummary(incomeTotal, expenseTotal) {
    const net = incomeTotal - expenseTotal;
    const expenseRatio = incomeTotal > 0 ? expenseTotal / incomeTotal : expenseTotal > 0 ? Infinity : 0;
    const level = net < 0 || expenseRatio >= 0.8 ? "critical" : expenseRatio >= 0.6 ? "watch" : "healthy";
    const label = level === "critical" ? "Critical" : level === "watch" ? "Watch" : "Healthy";
    const expenseRatioLabel = incomeTotal > 0 ? `${Math.round(expenseRatio * 100)}% of income`
      : expenseTotal > 0 ? "no income recorded" : "no income or expenses";
    return { net, level, label, expenseRatioLabel };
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
      const errorCode = typeof error?.code === "string" ? error.code.split("/").pop() : "";
      if (errorCode === "permission-denied") {
        authMessage = "Firestore denied access. Deploy firestore.rules to the same project as firebase-config.js and ensure userAccess/{UID} exists with active: true. An administrator can enable an existing account to create this record.";
      } else if (errorCode === "not-found") {
        authMessage = "The Cloud Firestore database was not found. Create the database in the Firebase project configured in firebase-config.js.";
      } else {
        authMessage = `Could not load your account data${errorCode ? ` (${errorCode})` : ""}. Check Firestore setup and security rules.`;
      }
      renderAuthScreen();
    }
  }

  async function showAdminPanel() {
    if (!isAdmin) return;
    const root = document.getElementById("modal-root");
    root.innerHTML = `<div class="modal-backdrop"><section class="modal admin-modal" role="dialog" aria-modal="true" aria-labelledby="admin-modal-title">
      <div class="modal-header"><div><h2 id="admin-modal-title">Account maintenance</h2><p>Create accounts and activate or deactivate access.</p></div><button class="modal-close" type="button" data-admin-close aria-label="Close">×</button></div>
      <div class="modal-form"><form id="admin-create-form"><div class="form-grid">
        <label class="form-field full"><span>Email</span><input type="email" name="email" autocomplete="off" required></label>
        <label class="form-field full"><span>Temporary password (at least 10 characters)</span><span class="password-input-wrap"><input type="password" name="password" minlength="10" autocomplete="new-password" required><button class="password-toggle" type="button" data-password-toggle aria-label="Show password" aria-pressed="false">Show</button></span></label>
      </div><div class="form-actions"><span></span><div class="form-actions-right"><button class="button primary" type="submit">Create active account</button></div></div></form>
      <div id="admin-user-list" class="admin-user-list" aria-live="polite">Loading accounts…</div></div>
    </section></div>`;
    bindPasswordToggles(root);
    root.querySelector("[data-admin-close]").addEventListener("click", () => { root.innerHTML = ""; });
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

  function pageHeading(title, subtitle, actions, extraClass = "") {
    return `<div class="page-heading${extraClass ? ` ${extraClass}` : ""}"><div><div class="eyebrow">YOUR MONEY, MADE CLEAR</div><h1>${title}</h1><p class="page-subtitle">${subtitle}</p></div><div class="heading-actions">${actions || ""}</div></div>`;
  }

  function emptyState(title, description, action) {
    return `<div class="empty-state"><strong>${title}</strong>${description}${action ? `<div style="margin-top:13px">${action}</div>` : ""}</div>`;
  }

  function render() {
    if (temporarilyHiddenPages.has(activePage) || !pageTitles[activePage]) activePage = "dashboard";
    document.getElementById("breadcrumb-current").textContent = pageTitles[activePage];
    document.getElementById("currency-select").value = state.currency;
    document.querySelectorAll(".nav-link").forEach((button) => button.classList.toggle("active",
      button.dataset.page === activePage || (button.dataset.page === "expenses" && activePage === "expense-types")));
    const root = document.getElementById("page-content");
    root.classList.toggle("monthly-sheet-page", activePage === "monthly");
    root.classList.toggle("monthly-sheet-view-mode", activePage === "monthly" && monthlySheetViewMode === "view");
    const previousMonthlyScroll = activePage === "monthly"
      ? Array.from(root.querySelectorAll(".sheet-scroll"), (element) => element.scrollLeft)
      : [];
    if (activePage === "dashboard") root.innerHTML = renderDashboard();
    if (activePage === "monthly") root.innerHTML = renderMonthlySheet();
    if (activePage === "expenses") root.innerHTML = renderExpenses();
    if (activePage === "expense-types") root.innerHTML = renderExpenseTypes();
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

  function renderPreservingFocus(elementId) {
    render();
    document.getElementById(elementId)?.focus();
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
    const periodLabel = periodMode === "year" ? String(overviewYear) : monthLabel(periodMonth);
    const paymentMethodFilterLabel = expensePaymentMethodFilterLabel(expenseReportPaymentMethod);
    const recordedIncome = periodMode === "year" ? incomeForYear(overviewYear) : incomeForMonth(periodMonth);
    const periodExpenses = state.expenses.filter((expense) =>
      (periodMode === "year"
        ? String(expense.month || "").slice(0, 4) === String(overviewYear)
        : expense.month === periodMonth)
      && (expenseReportPaymentMethod === "all"
        || (expenseReportPaymentMethod === "none" ? !expense.paymentMethod : expense.paymentMethod === expenseReportPaymentMethod)));
    const recordedExpenses = periodExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
    const { net, level, label, expenseRatioLabel } = cashflowSummary(recordedIncome, recordedExpenses);
    const expenseMetricLabel = periodMode === "year"
      ? expenseReportPaymentMethod === "all" ? "EXPENSES THIS YEAR" : "FILTERED EXPENSES THIS YEAR"
      : expenseReportPaymentMethod === "all" ? "EXPENSES THIS MONTH" : "FILTERED EXPENSES THIS MONTH";
    const monthValue = periodMonth.slice(5, 7);
    const creditDueTotal = cardMonthTotal("dueAmount", periodMonth);
    const creditPaymentTotal = cardMonthTotal("paid", periodMonth);
    const creditBalanceTotal = cardMonthTotal("balance", periodMonth);
    const creditUnpaidPercent = creditDueTotal > 0
      ? Math.max(creditBalanceTotal, 0) / creditDueTotal * 100
      : 0;
    const creditBalanceLevel = creditDueTotal > 0 && creditBalanceTotal > 0
      ? creditUnpaidPercent >= 80 ? "critical" : creditUnpaidPercent >= 60 ? "watch" : "healthy"
      : "healthy";
    const creditBalanceLabel = creditDueTotal <= 0
      ? creditBalanceTotal < 0 ? "Paid in full" : "No amount due"
      : creditBalanceTotal <= 0 ? "Paid in full"
        : creditBalanceLevel === "critical" ? "Critical"
          : creditBalanceLevel === "watch" ? "Watch" : "Healthy";
    const creditBalanceDescription = creditDueTotal > 0
      ? `${creditUnpaidPercent.toFixed(1)}% unpaid · watch at 60%, critical at 80%`
      : creditBalanceTotal < 0 ? "Payments exceed the amount due" : "No amount due to assess";
    const incomeExpenseLegend = `<div class="overview-metric-legend" aria-label="Income and expense dashboard color legend"><span><i class="overview-metric-key income"></i>Income</span><span><i class="overview-metric-key expenses"></i>Expenses</span><span><i class="overview-metric-key healthy"></i>Healthy net</span><span><i class="overview-metric-key watch"></i>Watch</span><span><i class="overview-metric-key critical"></i>Critical</span></div>`;
    const creditMetricLegend = `<div class="overview-metric-legend" aria-label="Credit card totals color legend"><span><i class="overview-metric-key credit-due"></i>Credit due</span><span><i class="overview-metric-key payments"></i>Payments</span><span><i class="overview-metric-key healthy"></i>Healthy / paid</span><span><i class="overview-metric-key watch"></i>Watch</span><span><i class="overview-metric-key critical"></i>Critical</span></div>`;
    const creditDashboard = periodMode === "month"
      ? `<section class="dashboard-accordion-subsection"><div class="dashboard-accordion-subheading"><h3>Credit card totals</h3><div class="panel-caption">All cards · ${escapeHtml(monthLabel(periodMonth))}</div></div><div class="cards-grid overview-expense-metrics">
        <div class="metric-card overview-metric-due"><div class="metric-top"><span class="metric-label">TOTAL CREDIT DUE</span><span class="metric-icon blue">◈</span></div><div class="metric-value">${money(creditDueTotal)}</div><div class="metric-foot">Amount due for ${escapeHtml(monthLabel(periodMonth))}</div></div>
        <div class="metric-card overview-metric-payment"><div class="metric-top"><span class="metric-label">TOTAL CREDIT PAYMENTS</span><span class="metric-icon green">＋</span></div><div class="metric-value">${money(creditPaymentTotal)}</div><div class="metric-foot">Payments recorded for ${escapeHtml(monthLabel(periodMonth))}</div></div>
        <div class="metric-card cashflow-${creditBalanceLevel} overview-metric-credit-balance"><div class="metric-top"><span class="metric-label">CREDIT DUE − PAYMENT</span><span class="metric-icon ${creditBalanceLevel === "critical" ? "red" : creditBalanceLevel === "watch" ? "amber" : "green"}">${creditBalanceLevel === "critical" || creditBalanceLevel === "watch" ? "!" : "✓"}</span></div><div class="metric-value">${money(creditBalanceTotal)}</div><div class="metric-foot"><span class="cashflow-status ${creditBalanceLevel}">${creditBalanceLabel}</span> · ${creditBalanceDescription}</div></div>
      </div>${creditMetricLegend}</section>`
      : "";
    const reportPeriodControl = `<label class="form-field"><span>Report period</span><select id="dashboard-period" aria-label="Report period"><option value="month" ${periodMode === "month" ? "selected" : ""}>Monthly report</option><option value="year" ${periodMode === "year" ? "selected" : ""}>Yearly report</option></select></label>`;
    const reportYearControl = `<label class="form-field"><span>Year</span><select id="dashboard-year" aria-label="Report year">${yearOptions(overviewYear)}</select></label>`;
    const reportMonthControl = periodMode === "month"
      ? `<label class="form-field"><span>Month</span><select id="dashboard-month" aria-label="Report month">${dashboardMonthOptions(monthValue)}</select></label>`
      : "";
    const paymentMethodControl = `<label class="form-field"><span>Payment method</span><select id="dashboard-payment-method" aria-label="Filter dashboard expenses by payment method">${expensePaymentMethodOptions(expenseReportPaymentMethod)}</select></label>`;
    const cards = `<details class="panel overview-expense-dashboard" data-overview-expense-dashboard${overviewExpenseDashboardExpanded ? " open" : ""}><summary class="panel-header overview-expense-dashboard-header"><div><h2 class="panel-title">${periodMode === "year" ? "Yearly income & expenses dashboard" : "Monthly expenses dashboard & Credit card totals"}</h2><div class="panel-caption">${escapeHtml(periodLabel)} · ${paymentMethodFilterLabel}</div></div></summary><div class="panel-body"><div class="cards-grid overview-expense-metrics">
      <div class="metric-card overview-metric-income"><div class="metric-top"><span class="metric-label">${periodMode === "year" ? "YEARLY INCOME" : "INCOME THIS MONTH"}</span><span class="metric-icon blue">♙</span></div><div class="metric-value">${money(recordedIncome)}</div><div class="metric-foot">Recorded 15th and 30th cutoff salaries</div></div>
      <div class="metric-card overview-metric-expenses"><div class="metric-top"><span class="metric-label">${expenseMetricLabel}</span><span class="metric-icon amber">−</span></div><div class="metric-value">${money(recordedExpenses)}</div><div class="metric-foot">${periodExpenses.length} recorded expense entr${periodExpenses.length === 1 ? "y" : "ies"} · ${paymentMethodFilterLabel}</div></div>
      <div class="metric-card cashflow-${level} overview-metric-net"><div class="metric-top"><span class="metric-label">${expenseReportPaymentMethod === "all" ? periodMode === "year" ? "YEARLY NET" : "MONTHLY NET" : "FILTERED NET"} · INCOME − EXPENSES</span><span class="metric-icon ${level === "critical" ? "red" : level === "watch" ? "amber" : "green"}">${level === "critical" || level === "watch" ? "!" : "✓"}</span></div><div class="metric-value">${money(net)}</div><div class="metric-foot">Based on ${paymentMethodFilterLabel.toLowerCase()} · <span class="cashflow-status ${level}">${label}</span> · ${expenseRatioLabel} · watch at 60%, critical at 80%</div></div>
    </div>${incomeExpenseLegend}${creditDashboard}</div></details>`;
    const chartMonthFilter = chartMonthFilterOptions();
    const chart = renderChart();
    const [utilizationYear, utilizationMonthNumber] = periodMonth.split("-").map(Number);
    const creditLimitCards = orderedCards().map((card, index) => {
      const monthData = cardMonthData(card, utilizationYear, utilizationMonthNumber - 1);
      return {
        card,
        index,
        limit: Number(card.limit || 0),
        monthData,
        paid: monthData.paid,
        monthlyDue: Math.max(monthData.dueAmount, 0)
      };
    });
    const creditLimitSortMetric = {
      limit: "limit",
      due: "monthlyDue",
      payment: "paid"
    }[creditLimitSortBy];
    creditLimitCards.sort((first, second) => creditLimitSortMetric
      ? second[creditLimitSortMetric] - first[creditLimitSortMetric] || first.index - second.index
      : first.index - second.index);
    const cardList = state.cards.length ? `<div class="card-list credit-limit-card-list">${creditLimitCards.map(({ card, limit, monthData, monthlyDue }) => {
      const utilization = limit > 0 ? monthlyDue / limit * 100 : 0;
      const usedPercent = Math.min(utilization, 100);
      const utilizationStatus = utilization > 100 ? "over-limit"
        : utilization > 80 ? "critical"
          : utilization >= 60 ? "watch" : "healthy";
      const compactPayment = new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: state.currency,
        notation: "compact",
        maximumFractionDigits: 1
      }).format(monthData.paid);
      const usedPieDescription = `${card.name}: ${money(monthlyDue)} due of ${money(limit)} limit in ${monthLabel(periodMonth)}, ${utilization.toFixed(0)}% of limit${utilization > 100 ? ", over limit" : ""}; ${money(monthData.paid)} paid`;
      const usedPie = limit > 0
        ? `<span class="credit-use-pie ${utilizationStatus}" role="button" tabindex="0" data-zoom-level="1" aria-label="${escapeHtml(`${usedPieDescription}. Current zoom: 1x. Click to cycle zoom.`)}" data-tooltip="${escapeHtml(usedPieDescription)}" title="${escapeHtml(usedPieDescription)}" style="--used-angle:${(usedPercent * 3.6).toFixed(1)}deg"><span class="credit-use-pie-payment"><small>PAID</small><strong>${escapeHtml(compactPayment)}</strong></span></span>`
        : "";
      return `<div class="card-row">${cardImageMarkup(card, "mini-card credit-use-card-image")}<div class="card-row-info"><div class="card-row-name">${escapeHtml(card.name)}</div><div class="card-row-number">${escapeHtml(card.bank)} ···· ${escapeHtml(card.last4 || "—")}</div></div>${usedPie}<div class="card-row-balance"><span class="credit-use-amount ${limit ? utilizationStatus : "no-limit"}">${money(monthlyDue)}</span><small>${limit ? `${utilization.toFixed(0)}% of limit · limit ${money(limit)}` : "limit not set"} · ${escapeHtml(monthLabel(periodMonth))}</small></div></div>`;
    }).join("")}<div class="credit-use-legend"><span><i class="credit-use-key healthy"></i>Under 60%</span><span><i class="credit-use-key watch"></i>60–80%</span><span><i class="credit-use-key critical"></i>Above 80% (within limit)</span><span><i class="credit-use-key over-limit"></i>Over limit</span><span><i class="credit-use-key available"></i>Remaining limit</span><span>Center: paid</span></div></div>` : emptyState("No cards added yet", "Add a card to start tracking your balances.", `<button class="button small" data-action="add-card">＋ Add a card</button>`);
    return `<div class="period-controls dashboard-period-controls">${reportPeriodControl}${reportYearControl}${reportMonthControl}${paymentMethodControl}</div>
      ${cards}
      <details class="panel dashboard-section-accordion" data-dashboard-accordion="credit-limit"${dashboardAccordionExpanded["credit-limit"] ? " open" : ""}><summary class="panel-header"><div><h2 class="panel-title">Credit limit vs actual use</h2><div class="panel-caption">Monthly amount due vs each card limit · ${escapeHtml(monthLabel(periodMonth))} · green &lt;60%, amber 60–80%, red &gt;80%, dark red over limit</div></div></summary><div class="panel-body"><div class="dashboard-accordion-actions"><div class="chart-filter-control"><label for="credit-limit-sort">Sort cards by</label><select id="credit-limit-sort" aria-label="Sort credit cards by limit, due amount, card sort number, or payment"><option value="sortNo" ${creditLimitSortBy === "sortNo" ? "selected" : ""}>Card sort no. (ascending)</option><option value="limit" ${creditLimitSortBy === "limit" ? "selected" : ""}>Credit limit (high to low)</option><option value="due" ${creditLimitSortBy === "due" ? "selected" : ""}>Due amount (high to low)</option><option value="payment" ${creditLimitSortBy === "payment" ? "selected" : ""}>Payment (high to low)</option></select></div><button class="icon-button" data-page="cards">Manage →</button></div>${cardList}</div></details>
      <details class="panel dashboard-section-accordion" data-dashboard-accordion="due-payment"${dashboardAccordionExpanded["due-payment"] ? " open" : ""}><summary class="panel-header"><div><h2 class="panel-title">Monthly due vs payment</h2><div class="panel-caption">${overviewYear} · ${dashboardChartSortBy === "month" ? "calendar order" : "months ranked high to low"}</div></div></summary><div class="panel-body"><div class="chart-panel-controls dashboard-accordion-controls"><div class="chart-filter-control"><label for="dashboard-chart-sort">Rank months by</label><select id="dashboard-chart-sort" aria-label="Rank months by month, payment, or due"><option value="month" ${dashboardChartSortBy === "month" ? "selected" : ""}>Month</option><option value="paid" ${dashboardChartSortBy === "paid" ? "selected" : ""}>Payment</option><option value="due" ${dashboardChartSortBy === "due" ? "selected" : ""}>Due</option></select></div><div class="chart-filter-control"><label for="dashboard-chart-month-filter">Month</label><select id="dashboard-chart-month-filter" aria-label="Filter monthly graph by month">${chartMonthFilter}</select></div><div class="chart-filter-control"><label for="dashboard-chart-card-filter">Credit card</label><select id="dashboard-chart-card-filter" aria-label="Filter monthly graph by credit card">${chartCardFilterOptions()}</select></div></div>${chart}</div></details>
      <details class="panel line-chart-panel dashboard-section-accordion" data-dashboard-accordion="line-chart"${dashboardAccordionExpanded["line-chart"] ? " open" : ""}><summary class="panel-header"><div><h2 class="panel-title">Payment vs due amount by month</h2><div class="panel-caption">${overviewYear} · 12-month trend · hover or focus a point to see how much remains unpaid</div></div></summary><div class="panel-body"><div class="dashboard-accordion-controls"><div class="chart-filter-control"><label for="dashboard-line-chart-card-filter">Credit card</label><select id="dashboard-line-chart-card-filter" aria-label="Filter line graph by credit card">${lineChartCardFilterOptions()}</select></div></div>${renderDuePaymentLineChart()}</div></details>`;
  }

  function chartCardFilterOptions() {
    const cards = orderedCards();
    if (dashboardChartCardFilterId && !cards.some((card) => card.id === dashboardChartCardFilterId)) {
      dashboardChartCardFilterId = "";
      sessionStorage.removeItem("ledgerly.dashboard-chart-card-filter");
    }
    return `<option value="" ${dashboardChartCardFilterId ? "" : "selected"}>All cards</option>${cards.map((card) => `<option value="${escapeHtml(card.id)}" ${card.id === dashboardChartCardFilterId ? "selected" : ""}>${escapeHtml(card.name)}</option>`).join("")}`;
  }

  function chartMonthFilterOptions() {
    const months = monthlyDuePaymentData(dashboardChartCardFilterId, true);
    if (dashboardChartMonthFilter !== "all" && !months.some((month) => month.value.slice(5, 7) === dashboardChartMonthFilter)) {
      dashboardChartMonthFilter = "all";
      sessionStorage.removeItem("ledgerly.dashboard-chart-month-filter");
    }
    const availableMonths = [...new Set(months.map((month) => month.value.slice(5, 7)))];
    return `<option value="all" ${dashboardChartMonthFilter === "all" ? "selected" : ""}>All months</option>${availableMonths.map((month) => {
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(2000, Number(month) - 1, 1));
      return `<option value="${month}" ${month === dashboardChartMonthFilter ? "selected" : ""}>${label}</option>`;
    }).join("")}`;
  }

  function lineChartCardFilterOptions() {
    const cards = orderedCards();
    if (dashboardLineChartCardFilterId && !cards.some((card) => card.id === dashboardLineChartCardFilterId)) {
      dashboardLineChartCardFilterId = "";
      sessionStorage.removeItem("ledgerly.dashboard-line-chart-card-filter");
    }
    return `<option value="" ${dashboardLineChartCardFilterId ? "" : "selected"}>All cards</option>${cards.map((card) => `<option value="${escapeHtml(card.id)}" ${card.id === dashboardLineChartCardFilterId ? "selected" : ""}>${escapeHtml(card.name)}</option>`).join("")}`;
  }

  function monthlyDuePaymentData(cardFilterId = dashboardChartCardFilterId, wholeYear = false) {
    const cards = orderedCards().filter((card) => !cardFilterId || card.id === cardFilterId);
    const months = [];
    const fullYear = wholeYear || periodMode === "year";
    const monthCount = fullYear ? 12 : 6;
    for (let offset = monthCount - 1; offset >= 0; offset -= 1) {
      const date = fullYear ? new Date(overviewYear, 11 - offset, 1) : new Date(today.getFullYear(), today.getMonth() - offset, 1);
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
    const months = monthlyDuePaymentData(dashboardChartCardFilterId, true)
      .filter((month) => dashboardChartMonthFilter === "all" || month.value.slice(5, 7) === dashboardChartMonthFilter)
      .sort((first, second) => dashboardChartSortBy === "month"
      ? first.value.localeCompare(second.value)
      : second[dashboardChartSortBy] - first[dashboardChartSortBy] || first.value.localeCompare(second.value));
    const max = Math.max(...months.flatMap((item) => [item.due, item.paid]), 1);
    const chartBars = (item) => {
      const dueHeight = item.due > 0 ? Math.max(item.due / max * 140, 2) : 0;
      const paidHeight = item.paid > 0 ? Math.max(item.paid / max * 140, 2) : 0;
      const current = item.value === periodMonth ? " current" : "";
      const coverageStatus = item.paidPercent === null ? "no-due"
        : item.paidPercent >= 80 ? "healthy"
          : item.paidPercent >= 60 ? "watch" : "critical";
      const detail = `${monthLabel(item.value)} · Amount due: ${money(item.due)} · Payments: ${money(item.paid)} · ${item.paidPercent === null ? "No amount due to calculate payment percentage" : `${item.paidPercent.toFixed(1)}% of amount due paid`}`;
      return `<div class="chart-month-group" role="button" tabindex="0" data-zoom-level="1" aria-label="${escapeHtml(`${detail}. Current zoom: 1x. Click to cycle zoom.`)}" data-tooltip="${escapeHtml(detail)}" title="${escapeHtml(detail)}"><div class="chart-month-bars"><div class="chart-bar due${current}" style="height:${dueHeight}px" title="Due: ${escapeHtml(money(item.due))}" aria-label="Due ${escapeHtml(money(item.due))}"></div><div class="chart-bar paid${current}" style="height:${paidHeight}px" title="Paid: ${escapeHtml(money(item.paid))}" aria-label="Paid ${escapeHtml(money(item.paid))}"></div></div><div class="chart-label">${item.label}</div><div class="chart-coverage ${coverageStatus}">${item.paidLabel}</div></div>`;
    };
    return `<div class="chart-area yearly-chart">${months.map(chartBars).join("")}</div><div class="chart-legend"><span class="legend-key"><i class="legend-dot due"></i>Amount due</span><span class="legend-key"><i class="legend-dot paid"></i>Payments</span><span class="legend-key"><i class="chart-coverage-dot critical"></i>Paid &lt;60%</span><span class="legend-key"><i class="chart-coverage-dot watch"></i>60 to &lt;80%</span><span class="legend-key"><i class="chart-coverage-dot healthy"></i>80%+</span>${dashboardChartCardFilterId ? `<span class="chart-filter-caption">${escapeHtml(cardById(dashboardChartCardFilterId)?.name || "")}</span>` : ""}</div>`;
  }

  function renderDuePaymentLineChart() {
    const months = monthlyDuePaymentData(dashboardLineChartCardFilterId, true);
    const totals = months.reduce((sum, item) => {
      sum.due += item.due;
      sum.paid += item.paid;
      sum.gap += item.gap;
      return sum;
    }, { due: 0, paid: 0, gap: 0 });
    const totalPaidPercent = totals.due > 0 ? totals.paid / totals.due * 100 : null;
    const rangeDescription = `${overviewYear} total`;
    const cardDescription = dashboardLineChartCardFilterId
      ? cardById(dashboardLineChartCardFilterId)?.name || "Selected card"
      : "All cards";
    const totalGapDescription = totals.gap > 0 ? "Still to pay"
      : totals.gap < 0 ? "Payments exceed amount due" : "Due fully covered";
    const monthRows = months.map((item) => `<tr><td class="table-first">${escapeHtml(monthLabel(item.value))}</td><td class="amount">${money(item.due)}</td><td class="amount">${money(item.paid)}</td><td class="amount">${money(item.gap)}</td><td>${item.paidPercent === null ? "—" : `${item.paidPercent.toFixed(1)}%`}</td></tr>`).join("");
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
    return `<div class="line-chart-summary cards-grid">
      <div class="metric-card"><div class="metric-top"><span class="metric-label">TOTAL AMOUNT DUE</span><span class="metric-icon blue">↓</span></div><div class="metric-value">${money(totals.due)}</div><div class="metric-foot">${escapeHtml(cardDescription)} · ${rangeDescription}</div></div>
      <div class="metric-card"><div class="metric-top"><span class="metric-label">TOTAL PAYMENTS</span><span class="metric-icon green">＋</span></div><div class="metric-value">${money(totals.paid)}</div><div class="metric-foot">${escapeHtml(cardDescription)} · ${rangeDescription}</div></div>
      <div class="metric-card ${totals.gap > 0 ? "cashflow-watch" : "cashflow-healthy"}"><div class="metric-top"><span class="metric-label">DUE − PAYMENTS</span><span class="metric-icon ${totals.gap > 0 ? "amber" : "green"}">${totals.gap > 0 ? "!" : "✓"}</span></div><div class="metric-value">${money(totals.gap)}</div><div class="metric-foot">${totalGapDescription}</div></div>
      <div class="metric-card"><div class="metric-top"><span class="metric-label">PAID COVERAGE</span><span class="metric-icon violet">%</span></div><div class="metric-value">${totalPaidPercent === null ? "—" : `${totalPaidPercent.toFixed(1)}%`}</div><div class="metric-foot">${totalPaidPercent === null ? "No amount due in this period" : "Total payments ÷ total amount due"}</div></div>
    </div><div class="due-payment-line-chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Monthly amount due and payment line graph">${grid}${line("due", "due")}${line("paid", "paid")}${labels}</svg></div><div class="chart-legend line-chart-legend"><span class="legend-key"><i class="line-legend-key due"></i>Amount due</span><span class="legend-key"><i class="line-legend-key paid"></i>Payments</span><span class="line-chart-gap-note">Point details show the unpaid gap (due minus payment).</span>${selectedCard}</div><div class="table-wrap line-chart-breakdown"><table><thead><tr><th class="table-first">MONTH</th><th>AMOUNT DUE</th><th>PAYMENTS</th><th>DUE − PAYMENTS</th><th>PAID</th></tr></thead><tbody>${monthRows}</tbody><tfoot><tr><th class="table-first">PERIOD TOTAL</th><td class="amount">${money(totals.due)}</td><td class="amount">${money(totals.paid)}</td><td class="amount">${money(totals.gap)}</td><td>${totalPaidPercent === null ? "—" : `${totalPaidPercent.toFixed(1)}%`}</td></tr></tfoot></table></div>${renderMonthlyDueChangeChart()}`;
  }

  function renderMonthlyDueChangeChart() {
    const months = monthlyDuePaymentData(dashboardLineChartCardFilterId, true);
    const cards = orderedCards().filter((card) => !dashboardLineChartCardFilterId || card.id === dashboardLineChartCardFilterId);
    const dueForMonth = (monthValue) => {
      const [year, month] = monthValue.split("-").map(Number);
      return cards.reduce((sum, card) => sum + cardMonthData(card, year, month - 1).dueAmount, 0);
    };
    const changes = months.map((item) => {
      const [year, month] = item.value.split("-").map(Number);
      const previousDate = new Date(year, month - 2, 1);
      const previousValue = `${previousDate.getFullYear()}-${String(previousDate.getMonth() + 1).padStart(2, "0")}`;
      const previousDue = dueForMonth(previousValue);
      const change = item.due - previousDue;
      return {
        ...item,
        previousValue,
        previousDue,
        change,
        changePercent: previousDue > 0 ? change / previousDue * 100 : null
      };
    });
    const width = 880;
    const height = 270;
    const left = 96;
    const right = 18;
    const top = 18;
    const bottom = 52;
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;
    const maxChange = Math.max(...changes.map((item) => Math.abs(item.change)), 1);
    const baseline = top + plotHeight / 2;
    const halfHeight = plotHeight / 2;
    const slotWidth = plotWidth / Math.max(changes.length, 1);
    const compactAmount = (value) => new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: state.currency,
      notation: "compact",
      maximumFractionDigits: 1
    }).format(value);
    const grid = Array.from({ length: 5 }, (_, index) => {
      const value = maxChange * (2 - index) / 2;
      const gridY = baseline - value / maxChange * halfHeight;
      const label = value > 0 ? `+${compactAmount(value)}` : compactAmount(value);
      const gridClass = value === 0 ? "due-change-zero-line" : "due-change-grid";
      return `<line class="${gridClass}" x1="${left}" y1="${gridY}" x2="${width - right}" y2="${gridY}"></line><text class="line-chart-axis-label" x="${left - 9}" y="${gridY + 3}" text-anchor="end">${escapeHtml(label)}</text>`;
    }).join("");
    const bars = changes.map((item, index) => {
      const center = left + slotWidth * (index + 0.5);
      const barHeight = Math.abs(item.change) / maxChange * halfHeight;
      const barY = item.change >= 0 ? baseline - barHeight : baseline;
      const barClass = item.change > 0 ? "increase" : item.change < 0 ? "decrease" : "unchanged";
      const amountChange = item.change > 0 ? `increased by ${money(item.change)}`
        : item.change < 0 ? `decreased by ${money(Math.abs(item.change))}` : "no change";
      const percentChange = item.changePercent === null
        ? "Percentage unavailable because previous month had no amount due"
        : `${item.change > 0 ? "+" : ""}${item.changePercent.toFixed(1)}%`;
      const detail = `${monthLabel(item.value)} · Amount due: ${money(item.due)} · Previous month (${monthLabel(item.previousValue)}): ${money(item.previousDue)} · ${amountChange} · ${percentChange}`;
      const percentLabel = item.changePercent === null
        ? item.due > 0 ? "New due" : "—"
        : `${item.change > 0 ? "+" : ""}${item.changePercent.toFixed(1)}%`;
      return `<g class="due-change-bar ${barClass}" tabindex="0" role="img" aria-label="${escapeHtml(detail)}"><title>${escapeHtml(detail)}</title><rect x="${center - Math.min(28, slotWidth * 0.32)}" y="${barY}" width="${Math.min(56, slotWidth * 0.64)}" height="${Math.max(barHeight, item.change === 0 ? 0 : 1)}" rx="3"></rect></g><text class="due-change-percent-label" x="${center}" y="${height - 31}" text-anchor="middle">${escapeHtml(percentLabel)}</text><text class="line-chart-month-label" x="${center}" y="${height - 12}" text-anchor="middle">${escapeHtml(item.label)}</text>`;
    }).join("");
    const selectedCard = dashboardLineChartCardFilterId
      ? cardById(dashboardLineChartCardFilterId)?.name || "Selected card"
      : "All cards";
    const rows = changes.map((item) => `<tr><td class="table-first">${escapeHtml(monthLabel(item.value))}</td><td class="amount">${money(item.due)}</td><td class="amount">${money(item.previousDue)}</td><td class="amount">${money(item.change)}</td><td>${item.changePercent === null ? "—" : `${item.changePercent > 0 ? "+" : ""}${item.changePercent.toFixed(1)}%`}</td></tr>`).join("");
    return `<details class="due-change-chart-section dashboard-nested-accordion" data-dashboard-accordion="due-change"${dashboardAccordionExpanded["due-change"] ? " open" : ""}><summary class="due-change-heading"><div><h3>Month-over-month credit due change</h3><div class="panel-caption">${escapeHtml(selectedCard)} · Red bars indicate increases, green bars decreases · percentages compare with the previous month</div></div></summary><div class="due-change-chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Month-over-month change in credit amount due">${grid}${bars}</svg></div><div class="due-change-legend"><span><i class="due-change-key increase"></i>Increase</span><span><i class="due-change-key decrease"></i>Decrease</span><span>First month compares with the month before the displayed range</span></div><div class="table-wrap due-change-breakdown"><table><thead><tr><th class="table-first">MONTH</th><th>AMOUNT DUE</th><th>PREVIOUS MONTH DUE</th><th>CHANGE</th><th>CHANGE %</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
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
        label: new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(monthlySheetYear, index, 1))
      };
    });
    const yearSelector = searchableFilterDropdown("monthly-sheet-year", "Report year", monthlySheetYear,
      Array.from({ length: 9 }, (_, index) => String(today.getFullYear() - 4 + index))
        .map((year) => ({ value: year, label: year })));
    const cardFilter = searchableFilterDropdown("monthly-sheet-card-filter", "Credit card", monthlyCardFilterId,
      [{ value: "", label: "All credit cards" }, ...cards.map((card) => ({ value: card.id, label: card.name }))]);
    const payrollCutoffFilter = searchableFilterDropdown("monthly-sheet-payroll-cutoff", "Payroll day", monthlySheetPayrollCutoff,
      [{ value: "all", label: "All" }, { value: "15", label: "15th" }, { value: "30", label: "30th" }]);
    const monthLabels = Array.from({ length: 12 }, (_, index) =>
      new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(monthlySheetYear, index, 1))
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
      const monthData = months.map((month) => cardMonthData(card, monthlySheetYear, month.index));
      const sums = {
        amountDue: monthData.reduce((sum, item) => sum + item.dueAmount, 0),
        payment: monthData.reduce((sum, item) => sum + item.paid, 0),
        interest: monthData.reduce((sum, item) => sum + item.interest, 0),
        balance: monthData.reduce((sum, item) => sum + item.balance, 0)
      };
      const cardInfo = `<strong>${escapeHtml(card.name)}</strong><span>${escapeHtml(card.bank)}${card.last4 ? ` ···· ${escapeHtml(card.last4)}` : ""}</span><small>${isViewMode ? "" : `Sort no. ${escapeHtml(card.sortNo)}<br>`}Payroll payment day: ${card.paymentDay ? `${escapeHtml(card.paymentDay)}th` : "Not set"}<br>Limit ${card.limit ? money(card.limit) : "not set"}<br>Current balance ${money(cardBalance)}</small>`;
      const statementRows = [
        `<tr class="sheet-data-row"><th class="sheet-card-name" rowspan="5">${cardInfo}</th><th class="sheet-row-label">Amount / total</th>${months.map((month) => {
          const data = cardMonthData(card, monthlySheetYear, month.index);
          return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${isViewMode ? (data.dueAmount ? money(data.dueAmount) : "—") : `<input class="sheet-edit-input" type="number" min="0" step="0.01" aria-label="${escapeHtml(card.name)} ${month.label} amount due" data-month-edit="amountDue" data-card-id="${escapeHtml(card.id)}" data-month="${data.month}" value="${data.dueAmount || ""}" placeholder="0.00">`}</td>`;
        }).join("")}${selectedTotalCell(money(sums.amountDue))}</tr>`,
        `<tr class="sheet-data-row"><th class="sheet-row-label">Payment (total)</th>${months.map((month) => {
          const data = cardMonthData(card, monthlySheetYear, month.index);
          return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${isViewMode ? (data.paid ? money(data.paid) : "—") : `<input class="sheet-edit-input" type="number" min="0" step="0.01" aria-label="${escapeHtml(card.name)} ${month.label} total payment" data-month-edit="payment" data-card-id="${escapeHtml(card.id)}" data-month="${data.month}" value="${data.paid || ""}" placeholder="0.00">`}</td>`;
        }).join("")}${selectedTotalCell(money(sums.payment))}</tr>`,
        `<tr class="sheet-data-row sheet-balance-row"><th class="sheet-row-label">Balance</th>${monthData.map((data, index) => `<td class="sheet-month-start sheet-number${currentMonthClass(months[index])} ${data.balance > 0 ? "sheet-unpaid" : "sheet-paid"}">${money(data.balance)}</td>`).join("")}${selectedTotalCell(money(sums.balance))}</tr>`,
        `<tr class="sheet-data-row"><th class="sheet-row-label">Due date</th>${months.map((month) => {
          const data = cardMonthData(card, monthlySheetYear, month.index);
          const dueStatus = dueDateStatusClass(data.dueDate, data.paid > 0 || hasPaymentForDueDate(card.id, data.dueDate));
          return `<td class="sheet-month-start${currentMonthClass(month)}">${isViewMode ? `<span class="sheet-view-date ${dueStatus}">${formatDate(data.dueDate)}</span>${dueDateInfoIcon(dueStatus)}` : `<div class="sheet-due-date-control"><input class="sheet-edit-input sheet-date-input ${dueStatus}" type="date" aria-label="${escapeHtml(card.name)} ${month.label} due date" data-month-edit="dueDate" data-card-id="${escapeHtml(card.id)}" data-month="${data.month}" value="${escapeHtml(data.dueDate)}">${dueDateInfoIcon(dueStatus)}</div>`}</td>`;
        }).join("")}${selectedTotalCell("—")}</tr>`,
        `<tr class="sheet-data-row sheet-card-end"><th class="sheet-row-label">Interest (reference)</th>${months.map((month) => {
          const data = cardMonthData(card, monthlySheetYear, month.index);
          return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${isViewMode ? (data.interest ? money(data.interest) : "—") : `<input class="sheet-edit-input" type="number" min="0" step="0.01" aria-label="${escapeHtml(card.name)} ${month.label} interest reference" data-month-edit="interest" data-card-id="${escapeHtml(card.id)}" data-month="${data.month}" value="${data.interest || ""}" placeholder="0.00">`}</td>`;
        }).join("")}${selectedTotalCell(money(sums.interest))}</tr>`
      ];
      return statementRows.join("");
    }).join("");
    const totalRow = (label, field, badgeClass) => `<tr class="sheet-total-row"><th class="sheet-row-label" colspan="2">${label}</th>${months.map((month) => {
      const total = displayedCards.reduce((sum, card) => sum + cardMonthData(card, monthlySheetYear, month.index)[field], 0);
      return `<td class="sheet-number${currentMonthClass(month)}"><span class="sheet-total-badge ${badgeClass}">${money(total)}</span></td>`;
    }).join("")}${monthlySheetShowSelectedTotal ? `<td class="sheet-annual-value"><span class="sheet-total-badge ${badgeClass}">${money(displayedCards.reduce((sum, card) => sum + months.reduce((monthTotal, month) => monthTotal + cardMonthData(card, monthlySheetYear, month.index)[field], 0), 0))}</span></td>` : ""}</tr>`;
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
      const monthKey = `${monthlySheetYear}-${String(month.index + 1).padStart(2, "0")}`;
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
        const monthKey = `${monthlySheetYear}-${String(month.index + 1).padStart(2, "0")}`;
        if (allCutoffsSelected) {
          const firstCutoff = incomeByPersonMonthCutoff(person.id, monthKey, "15");
          const secondCutoff = incomeByPersonMonthCutoff(person.id, monthKey, "30");
          return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${money(firstCutoff)}</td><td class="sheet-number${currentMonthClass(month)}">${money(secondCutoff)}</td><td class="sheet-number${currentMonthClass(month)}">${money(firstCutoff + secondCutoff)}</td>`;
        }
        const cutoffIncome = incomeByPersonMonthCutoff(person.id, monthKey, monthlySheetPayrollCutoff);
        return `<td class="sheet-month-start sheet-number${currentMonthClass(month)}">${money(cutoffIncome)}</td>`;
      }).join("");
      const rangeIncome = state.incomes.filter((income) => {
        if (income.personId !== person.id || String(income.month || "").slice(0, 4) !== String(monthlySheetYear)) return false;
        const monthIndex = Number(String(income.month).slice(5, 7)) - 1;
        return (allCutoffsSelected || income.cutoff === monthlySheetPayrollCutoff) && monthlySheetMonths.includes(monthIndex);
      })
        .reduce((sum, income) => sum + Number(income.amount || 0), 0);
      return `<tr><td class="sheet-card-cell"><strong>${escapeHtml(person.name)}</strong><span>${escapeHtml(person.note || "Salary income")}</span><small>Income recorded for ${monthlySheetYear}</small></td>${monthlyCells}${incomeSelectedTotalCell(money(rangeIncome))}</tr>`;
    }).join("");
    const incomeAnnualTotal = months.reduce((total, month) => {
      const monthKey = `${monthlySheetYear}-${String(month.index + 1).padStart(2, "0")}`;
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
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(monthlySheetYear, index, 1));
      rows[0].push(`${label} amount / total`, `${label} payment total`, `${label} balance`, `${label} due date`, `${label} interest reference`);
    });
    rows[0].push("Selected months total amount", "Selected months total payments", "Selected months total interest reference", "Selected months total balance");
    displayedMonthlyCards().filter((card) => allCutoffsSelected || !card.paymentDay || card.paymentDay === monthlySheetPayrollCutoff).forEach((card) => {
      const row = [card.name, card.bank, card.last4 || "", Number(card.limit || 0), card.paymentDay ? `${card.paymentDay}th` : "", cardTotals(card).balance];
      monthlySheetMonths.forEach((index) => {
        const data = cardMonthData(card, monthlySheetYear, index);
        row.push(data.dueAmount, data.paid, data.balance, data.dueDate, data.interest);
      });
      const range = monthlySheetMonths.map((index) => cardMonthData(card, monthlySheetYear, index));
      row.push(range.reduce((sum, item) => sum + item.dueAmount, 0), range.reduce((sum, item) => sum + item.paid, 0),
        range.reduce((sum, item) => sum + item.interest, 0), range.reduce((sum, item) => sum + item.balance, 0));
      rows.push(row);
    });
    rows.push([]);
    rows.push(["SALARY BY CUTOFF"]);
    const incomeHeader = ["Person"];
    monthlySheetMonths.forEach((index) => {
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(monthlySheetYear, index, 1));
      if (allCutoffsSelected) incomeHeader.push(`${label} 15th cutoff`, `${label} 30th cutoff`, `${label} total`);
      else incomeHeader.push(`${label} ${monthlySheetPayrollCutoff}th cutoff`);
    });
    incomeHeader.push("Selected months total");
    rows.push(incomeHeader);
    state.people.forEach((person) => {
      const row = [person.name];
      monthlySheetMonths.forEach((index) => {
        const month = `${monthlySheetYear}-${String(index + 1).padStart(2, "0")}`;
        if (allCutoffsSelected) {
          const first = incomeByPersonMonthCutoff(person.id, month, "15");
          const second = incomeByPersonMonthCutoff(person.id, month, "30");
          row.push(first, second, first + second);
        } else {
          row.push(incomeByPersonMonthCutoff(person.id, month, monthlySheetPayrollCutoff));
        }
      });
      row.push(state.incomes.filter((income) => {
        if (income.personId !== person.id || (!allCutoffsSelected && income.cutoff !== monthlySheetPayrollCutoff) || String(income.month || "").slice(0, 4) !== String(monthlySheetYear)) return false;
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
    link.download = `credit-card-monthly-sheet-${monthlySheetYear}.csv`;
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
      return `<tr><td>${escapeHtml(card.sortNo)}</td><td class="table-first"><div class="row-title">${cardImageMarkup(card, "mini-card my-card-list-image")}<div><strong>${escapeHtml(card.name)}</strong><div class="muted" style="font-size:9px;margin-top:3px">${escapeHtml(card.bank)} ···· ${escapeHtml(card.last4 || "—")} · Payroll ${card.paymentDay ? `${escapeHtml(card.paymentDay)}th` : "day not set"}</div></div></div></td><td>${limit ? money(limit) : "—"}</td><td>${Number(card.statementDay) ? `Day ${escapeHtml(card.statementDay)}` : "—"}</td><td>${dueDisplay}</td><td class="amount">${money(totals.balance)}</td><td>${limit ? `${utilization.toFixed(0)}%` : "—"}</td><td><button class="icon-button" data-edit="card" data-id="${escapeHtml(card.id)}">Edit</button><button class="icon-button" data-delete="card" data-id="${escapeHtml(card.id)}" aria-label="Delete ${escapeHtml(card.name)}">×</button></td></tr>`;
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
    const payrollTotal = payroll.reduce((sum, income) => sum + Number(income.amount || 0), 0);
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
      <details class="panel table-panel salary-accordion" data-salary-accordion="entries"${salaryEntriesExpanded ? " open" : ""}><summary class="panel-header salary-accordion-header"><div><h2 class="panel-title">Salary entries</h2><div class="panel-caption">${payroll.length} cutoff entr${payroll.length === 1 ? "y" : "ies"} for ${escapeHtml(periodLabel)}</div></div></summary><div class="table-wrap"><table><thead><tr><th class="table-first">PERSON</th><th>MONTH</th><th>CUTOFF PERIOD</th><th>RECEIVED DATE</th><th>CATEGORY</th><th>REMARKS / DETAILS</th><th>AMOUNT</th><th></th></tr></thead><tbody>${payrollRows}</tbody><tfoot><tr class="sheet-total-row"><th class="table-first" colspan="6">TOTAL SALARY</th><th class="amount">${money(payrollTotal)}</th><th></th></tr></tfoot></table></div></details>`;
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

  function expensePaymentMethodLabel(paymentMethod) {
    return paymentMethod === "cash" ? "By cash" : paymentMethod === "credit-card" ? "By credit card" : "—";
  }

  function expensePaymentMethodFilterLabel(paymentMethod) {
    return paymentMethod === "all" ? "All payment methods"
      : paymentMethod === "none" ? "No payment method" : expensePaymentMethodLabel(paymentMethod);
  }

  function expensePaymentMethodOptions(selectedValue) {
    return [
      ["all", "All methods"],
      ["cash", "By cash"],
      ["credit-card", "By credit card"],
      ["none", "No method"]
    ].map(([value, label]) => `<option value="${value}" ${selectedValue === value ? "selected" : ""}>${label}</option>`).join("");
  }

  function normalizeExpensePaymentMethod(value) {
    const text = String(value == null ? "" : value).trim().toLowerCase().replace(/^by\s+/, "").replace(/[\s_-]+/g, "");
    if (!text) return "";
    if (text === "cash") return "cash";
    if (text === "creditcard") return "credit-card";
    return null;
  }

  function renderExpenses() {
    const monthOptions = Array.from({ length: 12 }, (_, index) => {
      const month = String(index + 1).padStart(2, "0");
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(today.getFullYear(), index, 1));
      return `<option value="${month}" ${month === expenseReportMonth ? "selected" : ""}>${label}</option>`;
    }).join("");
    const expenseMonth = `${expenseReportYear}-${expenseReportMonth}`;
    const expenses = state.expenses.filter((expense) => expense.month === expenseMonth
      && (expenseReportCutoff === "all" || expense.cutoff === expenseReportCutoff)
      && (expenseReportPaymentMethod === "all"
        || (expenseReportPaymentMethod === "none" ? !expense.paymentMethod : expense.paymentMethod === expenseReportPaymentMethod)));
    const monthlyIncome = state.incomes.filter((income) => income.month === expenseMonth);
    const incomeTotal = monthlyIncome.reduce((sum, income) => sum + Number(income.amount || 0), 0);
    const compareExpenseType = (a, b) =>
      (expenseTypeById(a.expenseTypeId)?.name || "").localeCompare(expenseTypeById(b.expenseTypeId)?.name || "");
    expenses.sort((a, b) => {
      let comparison = expenseSortBy === "type" ? compareExpenseType(a, b)
        : expenseSortBy === "amount" ? Number(a.amount || 0) - Number(b.amount || 0)
          : String(a.cutoff || "").localeCompare(String(b.cutoff || ""));
      if (expenseSortDirection === "desc") comparison *= -1;
      return comparison || String(a.cutoff || "").localeCompare(String(b.cutoff || "")) || compareExpenseType(a, b);
    });
    const total = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
    const { net: monthlyNet, level: cashflowLevel, label: cashflowLabel, expenseRatioLabel } =
      cashflowSummary(incomeTotal, total);
    const cutoffFilterLabel = expenseReportCutoff === "all" ? "All cutoffs" : `${expenseReportCutoff}th cutoff`;
    const paymentMethodFilterLabel = expensePaymentMethodFilterLabel(expenseReportPaymentMethod);
    const activeExpenseFilters = [
      expenseReportCutoff === "all" ? "" : cutoffFilterLabel,
      expenseReportPaymentMethod === "all" ? "" : paymentMethodFilterLabel
    ].filter(Boolean).join(" · ");
    const expenseTotalLabel = expenseReportPaymentMethod !== "all" ? "FILTERED TOTAL"
      : expenseReportCutoff === "all" ? "MONTH TOTAL" : "CUTOFF TOTAL";
    const rows = expenses.length ? expenses.map((expense) => {
      const type = expenseTypeById(expense.expenseTypeId);
      return `<tr><td class="table-first"><strong>${escapeHtml(type?.name || "Removed expense type")}</strong></td><td>${escapeHtml(monthLabel(expense.month))}</td><td>${expense.cutoff === "15" ? "15th" : "30th"}</td><td class="amount">${money(expense.amount)}</td><td>${expensePaymentMethodLabel(expense.paymentMethod)}</td><td class="salary-remarks">${escapeHtml(expense.remarks || "—")}</td><td><button class="icon-button" data-expense-edit="${escapeHtml(expense.id)}">Edit</button><button class="icon-button" data-expense-delete="${escapeHtml(expense.id)}" aria-label="Delete expense">×</button></td></tr>`;
    }).join("") : `<tr><td colspan="7" class="empty-cell">No expenses recorded${expenseReportCutoff === "all" ? "" : ` for the ${expenseReportCutoff}th cutoff`} in ${escapeHtml(monthLabel(expenseMonth))}.</td></tr>`;
    const clearExpensesButton = `<button class="button" type="button" data-action="clear-expenses"${state.expenses.length ? "" : " disabled"}>Delete all expenses</button>`;
    const actions = `<button class="button primary" data-action="add-expense">＋ Add expense</button><button class="button" type="button" data-action="copy-expenses">Copy month</button><button class="button" type="button" data-action="select-expense-file">↑ Upload Excel / CSV</button><button class="button" type="button" data-action="download-expense-template">↓ Download Excel template</button>${clearExpensesButton}<input id="expense-import-file" type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" hidden>`;
    return `${pageHeading("Monthly expenses", "Track regular and one-time expenses by type, month, year, pay cutoff and payment method.", actions)}
      ${renderExpenseImportPanel()}
      <div class="cards-grid">
        <div class="metric-card"><div class="metric-top"><span class="metric-label">INCOME · ${escapeHtml(monthLabel(expenseMonth)).toUpperCase()}</span><span class="metric-icon green">＋</span></div><div class="metric-value">${money(incomeTotal)}</div><div class="metric-foot">People &amp; income · ${monthlyIncome.length} entr${monthlyIncome.length === 1 ? "y" : "ies"}</div></div>
        <div class="metric-card"><div class="metric-top"><span class="metric-label">EXPENSES · ${escapeHtml(monthLabel(expenseMonth)).toUpperCase()}</span><span class="metric-icon amber">−</span></div><div class="metric-value">${money(total)}</div><div class="metric-foot">${cutoffFilterLabel} · ${paymentMethodFilterLabel} · ${expenses.length} entr${expenses.length === 1 ? "y" : "ies"}</div></div>
        <div class="metric-card cashflow-${cashflowLevel}"><div class="metric-top"><span class="metric-label">FILTERED NET · INCOME − EXPENSES</span><span class="metric-icon ${cashflowLevel === "critical" ? "red" : cashflowLevel === "watch" ? "amber" : "green"}">${cashflowLevel === "critical" ? "!" : cashflowLevel === "watch" ? "!" : "✓"}</span></div><div class="metric-value">${money(monthlyNet)}</div><div class="metric-foot">Based on filtered expenses · <span class="cashflow-status ${cashflowLevel}">${cashflowLabel}</span> · ${expenseRatioLabel} · watch at 60%, critical at 80%</div></div>
      </div>
      <div class="period-controls salary-period-controls"><label class="form-field"><span>Month</span><select id="expense-report-month" aria-label="Filter expenses by month">${monthOptions}</select></label><label class="form-field"><span>Year</span><select id="expense-report-year" aria-label="Filter expenses by year">${expenseYearOptions(expenseReportYear)}</select></label><label class="form-field"><span>Pay cutoff</span><select id="expense-report-cutoff" aria-label="Filter expenses by pay cutoff"><option value="all" ${expenseReportCutoff === "all" ? "selected" : ""}>All cutoffs</option><option value="15" ${expenseReportCutoff === "15" ? "selected" : ""}>15th</option><option value="30" ${expenseReportCutoff === "30" ? "selected" : ""}>30th</option></select></label><label class="form-field"><span>Payment method</span><select id="expense-report-payment-method" aria-label="Filter expenses by payment method">${expensePaymentMethodOptions(expenseReportPaymentMethod)}</select></label></div>
      <details class="panel table-panel expense-list-accordion" data-expense-list-accordion${expenseListExpanded ? " open" : ""}><summary class="panel-header salary-accordion-header expense-list-accordion-header"><div><h2 class="panel-title">Expenses · ${escapeHtml(monthLabel(expenseMonth))}${activeExpenseFilters ? ` · ${escapeHtml(activeExpenseFilters)}` : ""}</h2><div class="panel-caption">${expenses.length} entr${expenses.length === 1 ? "y" : "ies"} · Total ${money(total)}</div></div></summary><div class="table-wrap"><table><thead><tr><th class="table-first"><button class="table-sort-button" type="button" data-expense-sort="type">EXPENSE TYPE${expenseSortBy === "type" ? `<span aria-hidden="true">${expenseSortDirection === "asc" ? " ↑" : " ↓"}</span>` : ""}</button></th><th>MONTH</th><th><button class="table-sort-button" type="button" data-expense-sort="cutoff">PAY CUTOFF${expenseSortBy === "cutoff" ? `<span aria-hidden="true">${expenseSortDirection === "asc" ? " ↑" : " ↓"}</span>` : ""}</button></th><th><button class="table-sort-button" type="button" data-expense-sort="amount">AMOUNT${expenseSortBy === "amount" ? `<span aria-hidden="true">${expenseSortDirection === "asc" ? " ↑" : " ↓"}</span>` : ""}</button></th><th>PAYMENT METHOD</th><th>REMARKS</th><th></th></tr></thead><tbody>${rows}</tbody><tfoot><tr class="sheet-total-row"><th class="table-first" colspan="3">${expenseTotalLabel}</th><th class="amount">${money(total)}</th><th colspan="3"></th></tr></tfoot></table></div></details>`;
  }

  function renderExpenseTypes() {
    const searchTerm = expenseTypeSearch.trim().toLocaleLowerCase();
    const filteredTypes = state.expenseTypes.filter((expenseType) => {
      const matchesSearch = !searchTerm || expenseType.name.toLocaleLowerCase().includes(searchTerm);
      const matchesStatus = expenseTypeStatus === "all"
        || (expenseTypeStatus === "active" ? expenseType.isActive !== false : expenseType.isActive === false);
      const matchesCutoff = expenseTypeCutoff === "all" || expenseType.defaultCutoff === expenseTypeCutoff;
      const matchesPaymentMethod = expenseTypePaymentMethod === "all"
        || (expenseTypePaymentMethod === "none" ? !expenseType.paymentMethod : expenseType.paymentMethod === expenseTypePaymentMethod);
      return matchesSearch && matchesStatus && matchesCutoff && matchesPaymentMethod;
    });
    filteredTypes.sort((a, b) => {
      let comparison = expenseTypeSortBy === "amount" ? Number(a.defaultAmount || 0) - Number(b.defaultAmount || 0)
        : expenseTypeSortBy === "cutoff" ? Number(a.defaultCutoff || 0) - Number(b.defaultCutoff || 0)
          : expenseTypeSortBy === "paymentMethod" ? String(a.paymentMethod || "").localeCompare(String(b.paymentMethod || ""))
          : expenseTypeSortBy === "status" ? Number(b.isActive !== false) - Number(a.isActive !== false)
            : a.name.localeCompare(b.name);
      if (expenseTypeSortDirection === "desc") comparison *= -1;
      return comparison || a.name.localeCompare(b.name);
    });
    const typeRows = filteredTypes.map((expenseType) =>
      `<tr><td class="table-first"><strong>${escapeHtml(expenseType.name)}</strong></td><td class="amount">${expenseType.defaultAmount === "" ? "—" : money(expenseType.defaultAmount)}</td><td>${expenseType.defaultCutoff ? `${expenseType.defaultCutoff}th` : "—"}</td><td>${expenseType.paymentMethod === "cash" ? "By cash" : expenseType.paymentMethod === "credit-card" ? "By credit card" : "—"}</td><td><span class="status-pill${expenseType.isActive ? "" : " inactive"}">${expenseType.isActive ? "Active" : "Inactive"}</span></td><td><button class="icon-button" data-expense-type-edit="${escapeHtml(expenseType.id)}">Edit</button><button class="icon-button" data-expense-type-toggle="${escapeHtml(expenseType.id)}">${expenseType.isActive ? "Deactivate" : "Activate"}</button><button class="icon-button" data-expense-type-delete="${escapeHtml(expenseType.id)}" aria-label="Delete ${escapeHtml(expenseType.name)}">×</button></td></tr>`
    ).join("");
    const actions = `<button class="button" type="button" data-action="select-expense-type-file">↑ Upload Excel / CSV</button><button class="button" type="button" data-action="download-expense-type-template">↓ Download Excel template</button><button class="button primary" data-action="add-expense-type">＋ Add type</button><input id="expense-type-import-file" type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" hidden>`;
    const sortButton = (field, label) => `<button class="table-sort-button" type="button" data-expense-type-sort="${field}">${label}${expenseTypeSortBy === field ? `<span aria-hidden="true">${expenseTypeSortDirection === "asc" ? " ↑" : " ↓"}</span>` : ""}</button>`;
    const activeCount = state.expenseTypes.filter((expenseType) => expenseType.isActive !== false).length;
    return `${pageHeading("Expense type maintenance", "Manage expense types, default amounts, pay cutoffs, payment methods and active status.", actions)}
      ${renderExpenseTypeImportPanel()}
      <div class="filter-bar expense-type-filters"><input id="expense-type-search" type="search" placeholder="Search expense types…" value="${escapeHtml(expenseTypeSearch)}" aria-label="Search expense types"><select id="expense-type-status" aria-label="Filter expense types by status"><option value="all" ${expenseTypeStatus === "all" ? "selected" : ""}>All statuses</option><option value="active" ${expenseTypeStatus === "active" ? "selected" : ""}>Active</option><option value="inactive" ${expenseTypeStatus === "inactive" ? "selected" : ""}>Inactive</option></select><select id="expense-type-cutoff" aria-label="Filter expense types by default pay cutoff"><option value="all" ${expenseTypeCutoff === "all" ? "selected" : ""}>All pay cutoffs</option><option value="15" ${expenseTypeCutoff === "15" ? "selected" : ""}>15th</option><option value="30" ${expenseTypeCutoff === "30" ? "selected" : ""}>30th</option></select><select id="expense-type-payment-method" aria-label="Filter expense types by payment method"><option value="all" ${expenseTypePaymentMethod === "all" ? "selected" : ""}>All payment methods</option><option value="cash" ${expenseTypePaymentMethod === "cash" ? "selected" : ""}>By cash</option><option value="credit-card" ${expenseTypePaymentMethod === "credit-card" ? "selected" : ""}>By credit card</option><option value="none" ${expenseTypePaymentMethod === "none" ? "selected" : ""}>No default</option></select><span class="expense-type-filter-count">${filteredTypes.length} shown · ${activeCount} active</span></div>
      <details class="panel table-panel expense-types-accordion" data-expense-types-accordion${expenseTypesListExpanded ? " open" : ""}><summary class="panel-header expense-types-accordion-header"><div><h2 class="panel-title">Expense types</h2><div class="panel-caption">${filteredTypes.length} of ${state.expenseTypes.length} types · ${activeCount} active</div></div></summary><div class="table-wrap"><table><thead><tr><th class="table-first">${sortButton("name", "EXPENSE TYPE")}</th><th>${sortButton("amount", "DEFAULT AMOUNT")}</th><th>${sortButton("cutoff", "PAY CUTOFF")}</th><th>${sortButton("paymentMethod", "PAYMENT METHOD")}</th><th>${sortButton("status", "IS ACTIVE")}</th><th></th></tr></thead><tbody>${typeRows || `<tr><td colspan="6" class="empty-cell">${state.expenseTypes.length ? "No expense types match these filters." : "No expense types yet."}</td></tr>`}</tbody></table></div></details>`;
  }

  function renderExpenseTypeImportPanel() {
    if (!expenseTypeImportState) return "";
    const invalidRows = expenseTypeImportState.rows.filter((row) => row.errors.length).length;
    const rows = expenseTypeImportState.rows.map((row) => {
      const status = row.errors.length
        ? `<span class="import-error">${escapeHtml(row.errors.join("; "))}</span>`
        : `<span class="status-pill">${state.expenseTypes.some((type) => type.name.toLowerCase() === row.name.toLowerCase()) ? "Update" : "New"}</span>`;
      const defaultAmountLabel = row.defaultAmount === "" ? "—" : Number.isFinite(row.defaultAmount) ? money(row.defaultAmount) : escapeHtml(row.defaultAmountRaw || "—");
      const defaultCutoffLabel = row.defaultCutoff === "15" || row.defaultCutoff === "30"
        ? `${row.defaultCutoff}th` : row.defaultCutoff === "" ? "—" : escapeHtml(row.defaultCutoffRaw || "—");
      const paymentMethodLabel = row.paymentMethod === "cash" ? "By cash"
        : row.paymentMethod === "credit-card" ? "By credit card"
          : row.paymentMethod === "" ? "—" : escapeHtml(row.paymentMethodRaw || "—");
      return `<tr><td>${row.rowNumber}</td><td>${escapeHtml(row.name || row.nameRaw)}</td><td class="amount">${defaultAmountLabel}</td><td>${defaultCutoffLabel}</td><td>${paymentMethodLabel}</td><td>${status}</td></tr>`;
    }).join("");
    const actions = `${expenseTypeImportState.rows.length || expenseTypeImportState.error ? '<button class="button" type="button" data-action="cancel-expense-type-import">Cancel</button>' : ""}${expenseTypeImportState.rows.length ? `<button class="button primary" type="button" data-action="commit-expense-type-import"${invalidRows || expenseTypeImportState.busy ? " disabled" : ""}>Import ${expenseTypeImportState.rows.length - invalidRows} type${expenseTypeImportState.rows.length - invalidRows === 1 ? "" : "s"}</button>` : ""}`;
    return `<section class="panel table-panel"><div class="panel-header"><div><h2 class="panel-title">Expense type import preview</h2><div class="panel-caption">${escapeHtml(expenseTypeImportState.fileName)} · ${expenseTypeImportState.rows.length} row${expenseTypeImportState.rows.length === 1 ? "" : "s"}${invalidRows ? ` · ${invalidRows} need correction` : ""}</div></div><div class="heading-actions">${actions}</div></div>${expenseTypeImportState.error ? `<div class="import-error" role="alert">${escapeHtml(expenseTypeImportState.error)}</div>` : ""}${expenseTypeImportState.busy ? '<div class="import-status">Reading expense type workbook…</div>' : ""}${rows ? `<div class="table-wrap"><table><thead><tr><th>ROW</th><th>EXPENSE TYPE</th><th>DEFAULT AMOUNT</th><th>PAY CUTOFF</th><th>PAYMENT METHOD</th><th>IMPORT ACTION</th></tr></thead><tbody>${rows}</tbody></table></div><div class="report-note">Matching names update their defaults and payment method when the column is present; new names are added as active. Existing active status and types omitted from this file are unchanged. Nothing is saved until you choose Import.</div>` : ""}</section>`;
  }

  function renderExpenseImportPanel() {
    if (!expenseImportState) return "";
    const invalidRows = expenseImportState.rows.filter((row) => row.errors.length).length;
    const rows = expenseImportState.rows.map((row) => {
      const status = row.errors.length
        ? `<span class="import-error">${escapeHtml(row.errors.join("; "))}</span>`
        : '<span class="status-pill">Ready</span>';
      const paymentMethodLabel = row.paymentMethod === "cash" || row.paymentMethod === "credit-card"
        ? expensePaymentMethodLabel(row.paymentMethod) : row.paymentMethod === null
          ? escapeHtml(row.paymentMethodRaw || "Invalid") : "—";
      return `<tr><td>${row.rowNumber}</td><td>${escapeHtml(row.expenseTypeName || row.expenseTypeRaw)}</td><td>${escapeHtml(row.monthName || row.monthRaw)}</td><td>${escapeHtml(row.year || row.yearRaw)}</td><td>${row.cutoff ? `${row.cutoff}th` : escapeHtml(row.cutoffRaw)}</td><td>${paymentMethodLabel}</td><td class="amount">${Number.isFinite(row.amount) ? money(row.amount) : escapeHtml(row.amountRaw)}</td><td class="salary-remarks">${escapeHtml(row.remarks)}</td><td>${status}</td></tr>`;
    }).join("");
    const actions = `${expenseImportState.rows.length || expenseImportState.error ? '<button class="button" type="button" data-action="cancel-expense-import">Cancel</button>' : ""}${expenseImportState.rows.length ? `<button class="button primary" type="button" data-action="commit-expense-import"${invalidRows || expenseImportState.busy ? " disabled" : ""}>Import ${expenseImportState.rows.length - invalidRows} entr${expenseImportState.rows.length - invalidRows === 1 ? "y" : "ies"}</button>` : ""}`;
    return `<section class="panel salary-import-panel"><div class="panel-header"><div><h2 class="panel-title">Expense import preview</h2><div class="panel-caption">${escapeHtml(expenseImportState.fileName)} · ${expenseImportState.rows.length} data row${expenseImportState.rows.length === 1 ? "" : "s"}${invalidRows ? ` · ${invalidRows} need correction` : ""}</div></div><div class="heading-actions">${actions}</div></div>${expenseImportState.error ? `<div class="import-error" role="alert">${escapeHtml(expenseImportState.error)}</div>` : ""}${expenseImportState.busy ? '<div class="import-status">Reading expense workbook…</div>' : ""}${rows ? `<div class="table-wrap"><table><thead><tr><th>ROW</th><th>EXPENSE TYPE</th><th>MONTH</th><th>YEAR</th><th>CUTOFF</th><th>PAYMENT METHOD</th><th>AMOUNT</th><th>REMARKS</th><th>STATUS</th></tr></thead><tbody>${rows}</tbody></table></div><div class="report-note">Rows with errors must be corrected and uploaded again. Nothing is saved until you choose Import.</div>` : ""}</section>`;
  }

  function openExpenseTemplateOptions() {
    const years = Array.from({ length: 5 }, (_, index) => today.getFullYear() - 2 + index);
    const selectedYear = today.getFullYear();
    const selectedMonth = today.getMonth() + 1;
    const selectedCutoff = today.getDate() <= 15 ? "15" : "30";
    const yearOptions = years.map((year) => `<option value="${year}" ${year === selectedYear ? "selected" : ""}>${year}</option>`).join("");
    const monthOptions = Array.from({ length: 12 }, (_, index) => {
      const month = index + 1;
      const label = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(selectedYear, index, 1));
      return `<option value="${month}" ${month === selectedMonth ? "selected" : ""}>${label}</option>`;
    }).join("");
    const fields = `<div class="form-field"><label for="expenseTemplateYear">Year *</label><select id="expenseTemplateYear" name="year" required>${yearOptions}</select></div>
      <div class="form-field"><label for="expenseTemplateMonth">Month *</label><select id="expenseTemplateMonth" name="month" required>${monthOptions}</select></div>
      <div class="form-field full"><label for="expenseTemplateCutoff">Pay cutoff *</label><select id="expenseTemplateCutoff" name="cutoff" required><option value="all">All cutoffs</option><option value="15" ${selectedCutoff === "15" ? "selected" : ""}>15th</option><option value="30" ${selectedCutoff === "30" ? "selected" : ""}>30th</option></select><small class="form-help">All cutoffs includes active expense types set to either the 15th or 30th in maintenance.</small></div>`;
    openSimpleModal("Download monthly expenses template", "Choose the period to prefill in the Excel template.", fields, "Download template", (data) => {
      const year = Number(data.year);
      const month = Number(data.month);
      if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || !["all", "15", "30"].includes(data.cutoff)) {
        toast("Choose a valid year, month and cutoff.", true);
        return false;
      }
      closeModal();
      downloadExpenseTemplate(year, month, data.cutoff);
      return true;
    });
  }

  async function downloadExpenseTemplate(templateYear, templateMonth, selectedCutoff) {
    if (!Number.isInteger(templateYear) || !Number.isInteger(templateMonth) || templateMonth < 1 || templateMonth > 12
      || !["all", "15", "30"].includes(selectedCutoff)) {
      toast("Choose a valid year, month and cutoff.", true);
      return;
    }
    const templateMonthName = new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(templateYear, templateMonth - 1, 1));
    try {
      const JSZIP_CDN = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
      const JSZip = await loadScript(JSZIP_CDN, "JSZip");
      const years = Array.from({ length: 5 }, (_, index) => String(today.getFullYear() - 2 + index));
      const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const cutoffs = ["15", "30"];
      const activeExpenseTypes = state.expenseTypes.filter((expenseType) =>
        expenseType.isActive
        && (selectedCutoff === "all" ? ["15", "30"].includes(expenseType.defaultCutoff) : expenseType.defaultCutoff === selectedCutoff)
        && String(expenseType.name || "").trim());
      if (!activeExpenseTypes.length) {
        toast(selectedCutoff === "all"
          ? "No active expense types have a 15th or 30th cutoff. Set a default cutoff in Expense type maintenance, then download again."
          : `No active expense types use the ${selectedCutoff}th cutoff. Set a default cutoff in Expense type maintenance, then download again.`, true);
        return;
      }
      const expenseTypes = activeExpenseTypes.map((expenseType) => String(expenseType.name).trim());
      const instructionRows = [
        ["Field", "Instructions"],
        ["Year", `Fills with ${templateYear} when an expense type is selected; blank when no type is selected.`],
        ["Month", `Fills with ${templateMonthName} when an expense type is selected; blank when no type is selected.`],
        ["Cutoff (15, 30)", selectedCutoff === "all"
          ? "Prefilled from each selected expense type's 15th or 30th maintenance cutoff."
          : `Prefilled with the selected ${selectedCutoff}th cutoff and the matching maintenance cutoff.`],
        ["Expense Type", selectedCutoff === "all"
          ? "Prefilled with active expense types maintained with either the 15th or 30th cutoff."
          : `Prefilled with active types maintained with a ${selectedCutoff}th cutoff. You can select another matching type from the dropdown.`],
        ["Amount", "Prefilled from the selected expense type's maintenance default amount. You can override it with an amount greater than or equal to zero."],
        ["Payment Method", "Prefilled from the selected expense type's maintenance payment method. Choose By cash or By credit card from the dropdown."],
        ["Remarks", "Optional."]
      ];
      const escapeXml = (value) => String(value == null ? "" : value)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
      const inlineCell = (reference, value) =>
        `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
      const rowXml = (rowNumber, cells) => `<row r="${rowNumber}">${cells.join("")}</row>`;
      const columnWidths = (widths) => widths.map(([index, width]) =>
        `<col min="${index}" max="${index}" width="${width}" customWidth="1"/>`
      ).join("");
      const dataRows = [
        rowXml(1, ["Year", "Month", "Cutoff (15, 30)", "Expense Type", "Amount", "Remarks", "Payment Method"]
          .map((value, index) => inlineCell(`${"ABCDEFG"[index]}1`, value)))
      ];
      const expenseTypeLookupRange = `Lists!$D$2:$G$${expenseTypes.length + 1}`;
      for (let rowNumber = 2; rowNumber <= 201; rowNumber += 1) {
        const expenseType = activeExpenseTypes[rowNumber - 2];
        const cutoffLookup = `VLOOKUP(D${rowNumber},${expenseTypeLookupRange},3,FALSE)`;
        const amountLookup = `VLOOKUP(D${rowNumber},${expenseTypeLookupRange},2,FALSE)`;
        const yearFormula = `IF(D${rowNumber}="","",${templateYear})`;
        const monthFormula = `IF(D${rowNumber}="","","${templateMonthName.replace(/"/g, '""')}")`;
        const cutoffFormula = `IF(D${rowNumber}="","",IFERROR(${cutoffLookup},""))`;
        const amountFormula = `IF(D${rowNumber}="","",IFERROR(IF(${amountLookup}="","",${amountLookup}),""))`;
        const paymentMethodFormula = `IF(D${rowNumber}="","",IFERROR(VLOOKUP(D${rowNumber},${expenseTypeLookupRange},4,FALSE),""))`;
        dataRows.push(rowXml(rowNumber, [
          `<c r="A${rowNumber}"><f>${escapeXml(yearFormula)}</f><v></v></c>`,
          `<c r="B${rowNumber}" t="str"><f>${escapeXml(monthFormula)}</f><v></v></c>`,
          `<c r="C${rowNumber}" t="str"><f>${escapeXml(cutoffFormula)}</f><v></v></c>`,
          inlineCell(`D${rowNumber}`, expenseType ? String(expenseType.name).trim() : ""),
          `<c r="E${rowNumber}" t="str"><f>${escapeXml(amountFormula)}</f><v></v></c>`,
          inlineCell(`F${rowNumber}`, ""),
          `<c r="G${rowNumber}" t="str"><f>${escapeXml(paymentMethodFormula)}</f><v></v></c>`
        ]));
      }
      const instructionXmlRows = instructionRows.map((values, rowIndex) => rowXml(
        rowIndex + 1,
        values.map((value, columnIndex) => inlineCell(`${"AB"[columnIndex]}${rowIndex + 1}`, value))
      ));
      const listValues = [
        ["Year", "Month", "Cutoff", "Expense Type", "Default Amount", "Default Pay Cutoff", "Default Payment Method"],
        ...Array.from({ length: Math.max(years.length, months.length, cutoffs.length, expenseTypes.length) }, (_, index) => [
          years[index] || "", months[index] || "", cutoffs[index] || "", expenseTypes[index] || "",
          activeExpenseTypes[index]?.defaultAmount ?? "", activeExpenseTypes[index]?.defaultCutoff || "",
          activeExpenseTypes[index]?.paymentMethod === "cash" ? "By cash" : activeExpenseTypes[index]?.paymentMethod === "credit-card" ? "By credit card" : ""
        ])
      ];
      const listXmlRows = listValues.map((values, rowIndex) => rowXml(
        rowIndex + 1,
        values.map((value, columnIndex) => inlineCell(`${"ABCDEFG"[columnIndex]}${rowIndex + 1}`, value))
      ));
      const validationXml = [
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="stop" sqref="A2:A201"><formula1>YearList</formula1></dataValidation>`,
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="stop" sqref="B2:B201"><formula1>MonthList</formula1></dataValidation>`,
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="stop" sqref="C2:C201"><formula1>CutoffList</formula1></dataValidation>`,
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="stop" sqref="D2:D201"><formula1>ExpenseTypeList</formula1></dataValidation>`,
        `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="stop" sqref="G2:G201"><formula1>&quot;By cash,By credit card&quot;</formula1></dataValidation>`
      ].join("");
      const worksheetXml = (dimension, rows, columns, options = {}) =>
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<dimension ref="${dimension}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews>` +
        `<sheetFormatPr defaultRowHeight="15"/><cols>${columns}</cols><sheetData>${rows.join("")}</sheetData>` +
        `${options.autoFilter ? `<autoFilter ref="${options.autoFilter}"/>` : ""}` +
        `${options.validations ? `<dataValidations count="5">${validationXml}</dataValidations>` : ""}` +
        `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>` +
        `</worksheet>`;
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
        `<sheet name="Monthly Expenses" sheetId="1" r:id="rId1"/>` +
        `<sheet name="Instructions" sheetId="2" r:id="rId2"/>` +
        `<sheet name="Lists" sheetId="3" state="hidden" r:id="rId3"/>` +
        `</sheets><definedNames>` +
        `<definedName name="YearList">Lists!$A$2:$A$${years.length + 1}</definedName>` +
        `<definedName name="MonthList">Lists!$B$2:$B$${months.length + 1}</definedName>` +
        `<definedName name="CutoffList">Lists!$C$2:$C$${cutoffs.length + 1}</definedName>` +
        `<definedName name="ExpenseTypeList">Lists!$D$2:$D$${expenseTypes.length + 1}</definedName>` +
        `</definedNames><calcPr calcId="191029" fullCalcOnLoad="1" forceFullCalc="1"/></workbook>`);
      zip.file("xl/_rels/workbook.xml.rels",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` +
        `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>` +
        `</Relationships>`);
      zip.file("xl/worksheets/sheet1.xml", worksheetXml(
        "A1:G201",
        dataRows,
        columnWidths([[1, 10], [2, 16], [3, 20], [4, 24], [5, 14], [6, 42], [7, 22]]),
        { autoFilter: "A1:G201", validations: true }
      ));
      zip.file("xl/worksheets/sheet2.xml", worksheetXml(
        `A1:B${instructionXmlRows.length}`,
        instructionXmlRows,
        columnWidths([[1, 22], [2, 78]])
      ));
      zip.file("xl/worksheets/sheet3.xml", worksheetXml(
        `A1:G${listValues.length}`,
        listXmlRows,
        columnWidths([[1, 12], [2, 18], [3, 12], [4, 32], [5, 18], [6, 18], [7, 24]])
      ));
      const file = await zip.generateAsync({
        type: "uint8array",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      });
      const blob = new Blob([file], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `monthly-expenses-${templateYear}-${String(templateMonth).padStart(2, "0")}-cutoff-${selectedCutoff}.xlsx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Monthly expenses Excel template downloaded.");
    } catch (error) {
      console.error("Could not create the monthly expenses Excel template.", error);
      toast(error instanceof Error ? error.message : "Could not create the monthly expenses Excel template.", true);
    }
  }

  async function downloadExpenseTypeTemplate() {
    try {
      const JSZIP_CDN = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
      const JSZip = await loadScript(JSZIP_CDN, "JSZip");
      const escapeXml = (value) => String(value == null ? "" : value)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
      const headerCells = ["Expense Type", "Default Amount", "Pay Cutoff", "Payment Method"]
        .map((value, index) => `<c r="${"ABCD"[index]}1" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`)
        .join("");
      const worksheetXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<dimension ref="A1:D201"/><sheetViews><sheetView workbookViewId="0"/></sheetViews>` +
        `<sheetFormatPr defaultRowHeight="15"/><cols>` +
        `<col min="1" max="1" width="28" customWidth="1"/>` +
        `<col min="2" max="2" width="18" customWidth="1"/>` +
        `<col min="3" max="3" width="16" customWidth="1"/>` +
        `<col min="4" max="4" width="22" customWidth="1"/>` +
        `</cols><sheetData><row r="1">${headerCells}</row></sheetData>` +
        `<autoFilter ref="A1:D201"/>` +
        `<dataValidations count="2"><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorStyle="stop" promptTitle="Pay Cutoff" prompt="Select 15 or 30." sqref="C2:C201"><formula1>&quot;15,30&quot;</formula1></dataValidation><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorStyle="stop" errorTitle="Invalid Payment Method" error="Choose By cash or By credit card." promptTitle="Payment Method" prompt="Select By cash or By credit card." sqref="D2:D201"><formula1>&quot;By cash,By credit card&quot;</formula1></dataValidation></dataValidations>` +
        `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>` +
        `</worksheet>`;
      const zip = new JSZip();
      zip.file("[Content_Types].xml",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `</Types>`);
      zip.file("_rels/.rels",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`);
      zip.file("xl/workbook.xml",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<bookViews><workbookView/></bookViews><sheets><sheet name="Expense Types" sheetId="1" r:id="rId1"/></sheets></workbook>`);
      zip.file("xl/_rels/workbook.xml.rels",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
        `</Relationships>`);
      zip.file("xl/worksheets/sheet1.xml", worksheetXml);
      const file = await zip.generateAsync({
        type: "uint8array",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      });
      const blob = new Blob([file], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "expense-types-template.xlsx";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Expense type Excel template downloaded.");
    } catch (error) {
      console.error("Could not create the expense type Excel template.", error);
      toast(error instanceof Error ? error.message : "Could not create the expense type Excel template.", true);
    }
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
    const availableExpenseTypes = state.expenseTypes
      .filter((type) => type.isActive || type.id === record?.expenseTypeId)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    const initialExpenseType = availableExpenseTypes.find((type) => type.id === record?.expenseTypeId) || availableExpenseTypes[0];
    const expenseTypeOptions = availableExpenseTypes.length
      ? availableExpenseTypes.map((type) => `<option value="${escapeHtml(type.id)}" ${type.id === initialExpenseType?.id ? "selected" : ""}>${escapeHtml(type.name)}${type.isActive ? "" : " (Inactive)"}</option>`).join("")
      : '<option value="">No active expense types</option>';
    const expenseTypeCutoffFilter = !editing
      ? `<div class="form-field full"><label for="expenseTypeCutoffFilter">Filter expense types by default cutoff</label><select id="expenseTypeCutoffFilter"><option value="all">All cutoffs</option><option value="15">15th only</option><option value="30">30th only</option></select><small class="form-help" id="expenseTypeCutoffFilterHelp">Types without a default cutoff appear under All cutoffs.</small></div>`
      : "";
    const paymentMethod = record?.paymentMethod || initialExpenseType?.paymentMethod || "";
    const fields = `${expenseTypeCutoffFilter}<div class="form-field full"><label for="expenseTypeId">Expense type *</label><select id="expenseTypeId" name="expenseTypeId" required>${expenseTypeOptions}</select></div>
      <div class="form-field"><label for="expenseMonth">Month *</label><select id="expenseMonth" name="monthNumber" required>${monthOptions}</select></div>
      <div class="form-field"><label for="expenseYear">Year *</label><select id="expenseYear" name="year" required>${expenseYearOptions(year)}</select></div>
      <div class="form-field"><label for="expenseCutoff">Pay cutoff *</label><select id="expenseCutoff" name="cutoff" required><option value="15" ${(record?.cutoff || initialExpenseType?.defaultCutoff || "15") === "15" ? "selected" : ""}>15th</option><option value="30" ${(record?.cutoff || initialExpenseType?.defaultCutoff) === "30" ? "selected" : ""}>30th</option></select></div>
      <div class="form-field"><label for="expensePaymentMethod">Payment method *</label><select id="expensePaymentMethod" name="paymentMethod" required><option value="" ${!paymentMethod ? "selected" : ""}>Choose method</option><option value="cash" ${paymentMethod === "cash" ? "selected" : ""}>By cash</option><option value="credit-card" ${paymentMethod === "credit-card" ? "selected" : ""}>By credit card</option></select></div>
      <div class="form-field"><label for="expenseAmount">Amount *</label><input id="expenseAmount" name="amount" type="number" min="0" step="0.01" required value="${escapeHtml(record?.amount ?? initialExpenseType?.defaultAmount ?? "")}" placeholder="0.00"></div>
      <div class="form-field full"><label for="expenseRemarks">Remarks</label><textarea id="expenseRemarks" name="remarks" rows="3" maxlength="500" placeholder="Optional details">${escapeHtml(record?.remarks || "")}</textarea></div>`;
    openSimpleModal(editing ? "Edit expense" : "Add monthly expense", "Enter an expense for the selected month and payroll cutoff.", fields, editing ? "Save expense" : "Add expense", (data) => {
      const monthValue = Number(data.monthNumber);
      const yearValue = Number(data.year);
      const amount = Number(data.amount);
      const selectedExpenseType = expenseTypeById(data.expenseTypeId);
      if (!selectedExpenseType || (!selectedExpenseType.isActive && selectedExpenseType.id !== record?.expenseTypeId) || !Number.isInteger(monthValue) || monthValue < 1 || monthValue > 12
        || !Number.isInteger(yearValue) || yearValue < 1900 || yearValue > 9999
        || !["15", "30"].includes(data.cutoff) || !["cash", "credit-card"].includes(data.paymentMethod) || !Number.isFinite(amount) || amount < 0) {
        toast("Check the expense type, month, year, cutoff, payment method and amount.", true);
        return false;
      }
      const expenseData = {
        expenseTypeId: data.expenseTypeId,
        month: `${yearValue}-${String(monthValue).padStart(2, "0")}`,
        cutoff: data.cutoff,
        paymentMethod: data.paymentMethod,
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
    const expenseTypeSelect = document.getElementById("expenseTypeId");
    const updateExpenseDefaults = () => {
      const selectedType = expenseTypeById(expenseTypeSelect.value);
      document.getElementById("expenseAmount").value = selectedType?.defaultAmount ?? "";
      document.getElementById("expenseCutoff").value = selectedType?.defaultCutoff || "15";
      document.getElementById("expensePaymentMethod").value = selectedType?.paymentMethod || "";
    };
    expenseTypeSelect?.addEventListener("change", updateExpenseDefaults);
    const expenseTypeCutoffSelect = document.getElementById("expenseTypeCutoffFilter");
    if (expenseTypeCutoffSelect && expenseTypeSelect) {
      expenseTypeCutoffSelect.addEventListener("change", () => {
        const selectedTypeId = expenseTypeSelect.value;
        const cutoff = expenseTypeCutoffSelect.value;
        const matchingTypes = availableExpenseTypes.filter((type) => cutoff === "all" || type.defaultCutoff === cutoff);
        expenseTypeSelect.innerHTML = matchingTypes.length
          ? matchingTypes.map((type) => `<option value="${escapeHtml(type.id)}">${escapeHtml(type.name)}</option>`).join("")
          : '<option value="">No active expense types for this cutoff</option>';
        const retainedType = matchingTypes.find((type) => type.id === selectedTypeId);
        const nextType = retainedType || matchingTypes[0];
        expenseTypeSelect.value = nextType?.id || "";
        const help = document.getElementById("expenseTypeCutoffFilterHelp");
        if (help) help.textContent = matchingTypes.length
          ? `${matchingTypes.length} expense type${matchingTypes.length === 1 ? "" : "s"} match this filter.`
          : "No active expense types use this default cutoff. Choose All cutoffs or update Expense type maintenance.";
        if (!retainedType) {
          if (nextType) updateExpenseDefaults();
          else {
            document.getElementById("expenseAmount").value = "";
            if (cutoff !== "all") document.getElementById("expenseCutoff").value = cutoff;
          }
        }
      });
    }
  }

  function openExpenseCopyForm() {
    const defaultTargetDate = new Date(expenseReportYear, Number(expenseReportMonth), 1);
    if (defaultTargetDate.getFullYear() > 9999) {
      defaultTargetDate.setFullYear(expenseReportYear, Number(expenseReportMonth) - 2, 1);
    }
    const defaultTargetMonth = String(defaultTargetDate.getMonth() + 1).padStart(2, "0");
    const targetYear = defaultTargetDate.getFullYear();
    const monthNames = Array.from({ length: 12 }, (_, index) =>
      new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(2000, index, 1)));
    const sourceMonthOptions = monthNames.map((name, index) => {
      const month = String(index + 1).padStart(2, "0");
      return `<option value="${month}" ${month === expenseReportMonth ? "selected" : ""}>${escapeHtml(name)}</option>`;
    }).join("");
    const destinationMonthOptions = monthNames.map((name, index) => {
      const month = String(index + 1).padStart(2, "0");
      return `<label class="month-filter-option" data-copy-expense-month-option><input type="checkbox" value="${month}" ${month === defaultTargetMonth ? "checked" : ""}><span>${escapeHtml(name)}</span></label>`;
    }).join("");
    const initialTargetMonthLabel = monthNames[Number(defaultTargetMonth) - 1];
    const fields = `<div class="form-field"><label for="copy-expense-source-year">Source year</label><select id="copy-expense-source-year" name="sourceYear" required>${expenseYearOptions(expenseReportYear)}</select></div>
      <div class="form-field"><label for="copy-expense-source-month">Source month</label><select id="copy-expense-source-month" name="sourceMonth" required>${sourceMonthOptions}</select></div>
      <div class="form-field full"><label for="copy-expense-cutoff">Source pay cutoff</label><select id="copy-expense-cutoff" name="sourceCutoff" required><option value="all" ${expenseReportCutoff === "all" ? "selected" : ""}>All cutoffs</option><option value="15" ${expenseReportCutoff === "15" ? "selected" : ""}>15th only</option><option value="30" ${expenseReportCutoff === "30" ? "selected" : ""}>30th only</option></select><small class="form-help">Copied entries keep their original cutoff.</small></div>
      <div class="form-field"><label for="copy-expense-target-year">Destination year</label><select id="copy-expense-target-year" name="targetYear" required>${expenseYearOptions(targetYear)}</select></div>
      <div class="form-field full"><span>Destination months</span><details class="month-filter-picker copy-month-picker" id="copy-expense-month-picker"><summary class="month-filter-trigger" id="copy-expense-month-summary" aria-label="Destination months: ${escapeHtml(initialTargetMonthLabel)}" title="${escapeHtml(initialTargetMonthLabel)}">${escapeHtml(initialTargetMonthLabel)}</summary><div class="month-filter-menu"><div class="month-filter-actions"><button class="button small" type="button" data-copy-month-action="all">Select all</button><button class="button small" type="button" data-copy-month-action="clear">Clear</button></div><div class="month-filter-options" role="group" aria-label="Select destination months">${destinationMonthOptions}</div></div></details><small class="form-help">Choose one or more months in the destination year.</small></div>
      <div class="form-field full"><small class="form-help">Existing destination expenses are kept. Exact matches by type, cutoff, payment method, amount and remarks are skipped.</small></div>`;
    openSimpleModal("Copy monthly expenses", "Select the source period and the destination year and months.", fields, "Copy expenses", (data) => {
      const sourceMonthNumber = Number(data.sourceMonth);
      const sourceYearNumber = Number(data.sourceYear);
      const targetYearNumber = Number(data.targetYear);
      const targetMonthNumbers = Array.from(document.querySelectorAll("#copy-expense-month-picker input:checked"))
        .map((input) => Number(input.value));
      if (!["all", "15", "30"].includes(data.sourceCutoff)
        || !Number.isInteger(sourceMonthNumber) || sourceMonthNumber < 1 || sourceMonthNumber > 12
        || !Number.isInteger(sourceYearNumber) || sourceYearNumber < 1900 || sourceYearNumber > 9999
        || !Number.isInteger(targetYearNumber) || targetYearNumber < 1900 || targetYearNumber > 9999
        || !targetMonthNumbers.length || targetMonthNumbers.some((month) => month < 1 || month > 12)) {
        toast("Choose a valid source period, cutoff, destination year and at least one destination month.", true);
        return false;
      }
      const sourceMonth = `${sourceYearNumber}-${String(sourceMonthNumber).padStart(2, "0")}`;
      const destinationMonths = targetMonthNumbers.map((month) => `${targetYearNumber}-${String(month).padStart(2, "0")}`);
      const sourceExpenses = state.expenses.filter((expense) => expense.month === sourceMonth
        && (data.sourceCutoff === "all" || expense.cutoff === data.sourceCutoff));
      if (!sourceExpenses.length) {
        toast(`No expenses found for ${data.sourceCutoff === "all" ? "all cutoffs" : `${data.sourceCutoff}th cutoff`} in ${monthLabel(sourceMonth)}.`, true);
        return false;
      }
      const duplicates = (first, second) => first.expenseTypeId === second.expenseTypeId
        && String(first.cutoff || "") === String(second.cutoff || "")
        && String(first.paymentMethod || "") === String(second.paymentMethod || "")
        && Number(first.amount || 0) === Number(second.amount || 0)
        && String(first.remarks || "") === String(second.remarks || "");
      let skipped = 0;
      const copies = [];
      destinationMonths.forEach((destinationMonth) => {
        const destinationExpenses = state.expenses.filter((expense) => expense.month === destinationMonth);
        const matchedDestinationIndexes = new Set();
        sourceExpenses.forEach((sourceExpense) => {
          const duplicateIndex = destinationExpenses.findIndex((destinationExpense, index) =>
            !matchedDestinationIndexes.has(index) && duplicates(destinationExpense, sourceExpense));
          if (duplicateIndex >= 0) {
            matchedDestinationIndexes.add(duplicateIndex);
            skipped += 1;
            return;
          }
          copies.push({
            id: id(),
            expenseTypeId: sourceExpense.expenseTypeId,
            month: destinationMonth,
            cutoff: sourceExpense.cutoff,
            paymentMethod: sourceExpense.paymentMethod || "",
            amount: Number(sourceExpense.amount || 0),
            remarks: String(sourceExpense.remarks || "")
          });
        });
      });
      if (!copies.length) {
        closeModal();
        toast(`No expenses copied. All ${skipped} matching entr${skipped === 1 ? "y is" : "ies are"} already in the selected destination months.`);
        return true;
      }
      state.expenses.push(...copies);
      if (!saveState()) {
        const copiedIds = new Set(copies.map((expense) => expense.id));
        state.expenses = state.expenses.filter((expense) => !copiedIds.has(expense.id));
        return false;
      }
      closeModal();
      render();
      toast(`Copied ${copies.length} entr${copies.length === 1 ? "y" : "ies"} to ${destinationMonths.length} month${destinationMonths.length === 1 ? "" : "s"}${skipped ? `; skipped ${skipped} exact duplicate${skipped === 1 ? "" : "s"}` : ""}.`);
      return true;
    });
    const copyMonthPicker = document.getElementById("copy-expense-month-picker");
    const copyMonthSummary = document.getElementById("copy-expense-month-summary");
    const copyMonthOptions = Array.from(document.querySelectorAll("#copy-expense-month-picker [data-copy-expense-month-option]"));
    const updateCopyMonthSummary = () => {
      const labels = copyMonthOptions.filter((option) => option.querySelector("input").checked)
        .map((option) => option.querySelector("span").textContent);
      const summary = labels.length === 12 ? "All months" : labels.length ? labels.join(", ") : "Select months";
      if (copyMonthSummary) {
        copyMonthSummary.textContent = summary;
        copyMonthSummary.title = summary;
        copyMonthSummary.setAttribute("aria-label", `Destination months: ${summary}`);
      }
    };
    copyMonthOptions.forEach((option) => option.querySelector("input").addEventListener("change", updateCopyMonthSummary));
    const selectAllCopyMonths = document.querySelector('[data-copy-month-action="all"]');
    if (selectAllCopyMonths) selectAllCopyMonths.addEventListener("click", () => {
      copyMonthOptions.forEach((option) => { option.querySelector("input").checked = true; });
      updateCopyMonthSummary();
    });
    const clearCopyMonths = document.querySelector('[data-copy-month-action="clear"]');
    if (clearCopyMonths) clearCopyMonths.addEventListener("click", () => {
      copyMonthOptions.forEach((option) => { option.querySelector("input").checked = false; });
      updateCopyMonthSummary();
    });
    if (copyMonthPicker) copyMonthPicker.addEventListener("toggle", () => {
      if (copyMonthPicker.open) copyMonthOptions[0]?.querySelector("input").focus();
    });
  }

  function openExpenseTypeForm(record) {
    const editing = Boolean(record);
    const fields = `<div class="form-field full"><label for="expenseTypeName">Expense type *</label><input id="expenseTypeName" name="name" required maxlength="60" value="${escapeHtml(record?.name || "")}" placeholder="Enter an expense type"></div>
      <div class="form-field full"><label for="expenseTypeDefaultAmount">Default amount (optional)</label><input id="expenseTypeDefaultAmount" name="defaultAmount" type="number" min="0" step="0.01" value="${escapeHtml(record?.defaultAmount ?? "")}" placeholder="0.00"><small class="form-help">Prefills the amount when recording an expense with this type.</small></div>
      <div class="form-field full"><label for="expenseTypeDefaultCutoff">Default pay cutoff (optional)</label><select id="expenseTypeDefaultCutoff" name="defaultCutoff"><option value="" ${!record?.defaultCutoff ? "selected" : ""}>No default</option><option value="15" ${record?.defaultCutoff === "15" ? "selected" : ""}>15th</option><option value="30" ${record?.defaultCutoff === "30" ? "selected" : ""}>30th</option></select><small class="form-help">Prefills Pay Cutoff when recording an expense with this type.</small></div>
      <div class="form-field full"><label for="expenseTypePaymentMethod">Payment method (optional)</label><select id="expenseTypePaymentMethod" name="paymentMethod"><option value="" ${!record?.paymentMethod ? "selected" : ""}>No default</option><option value="cash" ${record?.paymentMethod === "cash" ? "selected" : ""}>By cash</option><option value="credit-card" ${record?.paymentMethod === "credit-card" ? "selected" : ""}>By credit card</option></select></div>
      <label class="form-field full expense-type-active-field"><input id="expenseTypeActive" name="isActive" type="checkbox" ${record?.isActive !== false ? "checked" : ""}><span>Is Active</span></label>`;
    openSimpleModal(editing ? "Edit expense type" : "Add expense type", "Enter an expense type and choose whether it is available for new monthly expenses.", fields, editing ? "Save type" : "Add type", (data) => {
      const name = String(data.name || "").trim();
      if (!name) {
        toast("Enter an expense type name.", true);
        return false;
      }
      if (state.expenseTypes.some((type) => type.id !== (record?.id || "") && type.name.toLowerCase() === name.toLowerCase())) {
        toast("That expense type already exists.", true);
        return false;
      }
      const defaultAmountText = String(data.defaultAmount || "").trim();
      const defaultAmount = defaultAmountText ? Number(defaultAmountText) : "";
      if (defaultAmountText && (!Number.isFinite(defaultAmount) || defaultAmount < 0)) {
        toast("Default amount must be a decimal amount of zero or greater.", true);
        return false;
      }
      if (!["", "15", "30"].includes(data.defaultCutoff)) {
        toast("Default pay cutoff must be 15 or 30.", true);
        return false;
      }
      if (!["", "cash", "credit-card"].includes(data.paymentMethod)) {
        toast("Choose a valid payment method.", true);
        return false;
      }
      const isActive = data.isActive === "on";
      if (editing) state.expenseTypes = state.expenseTypes.map((type) => type.id === record.id ? { ...type, name, defaultAmount, defaultCutoff: data.defaultCutoff, paymentMethod: data.paymentMethod, isActive } : type);
      else state.expenseTypes.push({ id: id(), name, defaultAmount, defaultCutoff: data.defaultCutoff, paymentMethod: data.paymentMethod, isActive });
      if (!saveState()) return false;
      closeModal();
      render();
      toast(`Expense type ${editing ? "renamed" : "added"}.`);
      return true;
    });
  }

  function openSimpleModal(title, intro, fields, submitLabel, onSubmit) {
    const modalRoot = document.getElementById("modal-root");
    modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><div><h2 id="modal-title">${escapeHtml(title)}</h2><p>${escapeHtml(intro)}</p></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div><form class="modal-form" id="simple-record-form"><div class="form-grid">${fields}</div><div class="form-actions"><span></span><div class="form-actions-right"><button type="button" class="button" data-close-modal>Cancel</button><button type="submit" class="button primary">${escapeHtml(submitLabel)}</button></div></div></form></section></div>`;
    modalRoot.querySelectorAll("[data-close-modal]").forEach((button) => button.addEventListener("click", closeModal));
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

  function deleteAllExpenses() {
    if (!state.expenses.length) return;
    const count = state.expenses.length;
    if (!window.confirm(`Delete all ${count} monthly expense records? This cannot be undone. Expense types and all other finance data will remain.`)) return;
    state.expenses = [];
    if (!saveState()) return;
    render();
    toast(`Deleted ${count} monthly expense record${count === 1 ? "" : "s"}.`);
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

  function toggleExpenseType(typeId) {
    const expenseType = expenseTypeById(typeId);
    if (!expenseType) return;
    state.expenseTypes = state.expenseTypes.map((type) => type.id === typeId ? { ...type, isActive: !type.isActive } : type);
    if (!saveState()) return;
    render();
    toast(`Expense type ${expenseType.isActive ? "deactivated" : "activated"}.`);
  }

  async function processExpenseTypeUpload(file) {
    if (!file) return;
    expenseTypeImportState = { fileName: file.name, rows: [], error: "", busy: true };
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
      const typeColumn = headers.findIndex((header) => ["expensetype", "type", "name"].includes(header));
      const amountColumn = headers.findIndex((header) => ["defaultamount", "amount"].includes(header));
      const cutoffColumn = headers.findIndex((header) => ["paycutoff", "defaultpaycutoff", "cutoff"].includes(header));
      const paymentMethodColumn = headers.findIndex((header) => ["paymentmethod", "defaultpaymentmethod", "payment"].includes(header));
      const missing = [];
      if (typeColumn < 0) missing.push("Expense Type");
      if (amountColumn < 0) missing.push("Default Amount");
      if (cutoffColumn < 0) missing.push("Pay Cutoff");
      if (missing.length) throw new Error(`Missing required columns: ${missing.join(", ")}.`);
      const dataRows = values.slice(1).map((cells, index) => ({ cells, rowNumber: index + 2 }))
        .filter(({ cells }) => cells.some((value) => String(value == null ? "" : value).trim() !== ""));
      if (!dataRows.length) throw new Error("No expense type rows were found in the first worksheet.");
      const seenNames = new Set();
      expenseTypeImportState.rows = dataRows.map(({ cells, rowNumber }) => {
        const nameRaw = String(cells[typeColumn] == null ? "" : cells[typeColumn]);
        const name = nameRaw.trim();
        const defaultAmountRaw = String(cells[amountColumn] == null ? "" : cells[amountColumn]).trim();
        const defaultAmount = defaultAmountRaw ? spreadsheetAmount(cells[amountColumn]) : "";
        const defaultCutoffRaw = String(cells[cutoffColumn] == null ? "" : cells[cutoffColumn]).trim();
        const cutoffText = defaultCutoffRaw.toLowerCase().replace(/(?:st|nd|rd|th)$/, "");
        const defaultCutoff = defaultCutoffRaw ? (["15", "30"].includes(cutoffText) ? cutoffText : null) : "";
        const paymentMethodRaw = paymentMethodColumn < 0 ? undefined : String(cells[paymentMethodColumn] == null ? "" : cells[paymentMethodColumn]).trim();
        const paymentMethod = paymentMethodRaw == null ? undefined : normalizeExpensePaymentMethod(paymentMethodRaw);
        const errors = [];
        if (!name) errors.push("Expense Type is required");
        else if (name.length > 60) errors.push("Expense Type may not exceed 60 characters");
        const normalizedName = name.toLowerCase();
        if (normalizedName && seenNames.has(normalizedName)) errors.push("Duplicate Expense Type in upload");
        if (normalizedName) seenNames.add(normalizedName);
        if (defaultAmountRaw && (!Number.isFinite(defaultAmount) || defaultAmount < 0)) errors.push("Default Amount must be a decimal amount of zero or greater");
        if (defaultCutoff === null) errors.push("Pay Cutoff must be 15 or 30");
        if (paymentMethod === null) errors.push("Payment Method must be By cash or By credit card");
        return { rowNumber, name, nameRaw, defaultAmount, defaultAmountRaw, defaultCutoff, defaultCutoffRaw, paymentMethod, paymentMethodRaw, errors };
      });
      expenseTypeImportState.error = "";
    } catch (error) {
      console.error("Expense type workbook upload failed.", error);
      expenseTypeImportState.rows = [];
      expenseTypeImportState.error = error instanceof Error ? error.message : "Could not read the expense type workbook.";
    } finally {
      expenseTypeImportState.busy = false;
      render();
      const fileInput = document.getElementById("expense-type-import-file");
      if (fileInput) fileInput.value = "";
    }
  }

  function commitExpenseTypeUpload() {
    if (!expenseTypeImportState || expenseTypeImportState.busy || !expenseTypeImportState.rows.length) return;
    if (expenseTypeImportState.rows.some((row) => row.errors.length)) {
      toast("Correct all invalid rows before importing.", true);
      return;
    }
    expenseTypeImportState.rows.forEach((row) => {
      const existing = state.expenseTypes.find((type) => type.name.toLowerCase() === row.name.toLowerCase());
      if (existing) {
        state.expenseTypes = state.expenseTypes.map((type) => type.id === existing.id
          ? { ...type, name: row.name, defaultAmount: row.defaultAmount, defaultCutoff: row.defaultCutoff, ...(row.paymentMethod !== undefined ? { paymentMethod: row.paymentMethod } : {}) }
          : type);
      } else {
        state.expenseTypes.push({ id: id(), name: row.name, isActive: true, defaultAmount: row.defaultAmount, defaultCutoff: row.defaultCutoff, paymentMethod: row.paymentMethod || "" });
      }
    });
    if (!saveState()) return;
    const count = expenseTypeImportState.rows.length;
    expenseTypeImportState = null;
    render();
    toast(`${count} expense type${count === 1 ? "" : "s"} imported.`);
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
        cutoff: findColumn("paycutoff", "payrollcutoff", "cutoff", "cutoffperiod", "cutoff1530"),
        paymentMethod: findColumn("paymentmethod", "payment", "paymentmode"),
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
        const matchedType = state.expenseTypes.find((type) => type.isActive && type.name.toLowerCase() === expenseTypeRaw.toLowerCase());
        const monthRaw = getCell(cells, columns.month);
        const month = expenseMonthNumber(monthRaw);
        const yearRaw = getCell(cells, columns.year);
        const yearText = String(yearRaw == null ? "" : yearRaw).trim();
        const year = /^\d{4}$/.test(yearText) ? Number(yearText) : 0;
        const cutoffRaw = getCell(cells, columns.cutoff);
        const cutoff = salaryCutoffFromCell(cutoffRaw);
        const paymentMethodRaw = columns.paymentMethod < 0
          ? undefined : String(getCell(cells, columns.paymentMethod) == null ? "" : getCell(cells, columns.paymentMethod)).trim();
        const suppliedPaymentMethod = paymentMethodRaw == null ? undefined : normalizeExpensePaymentMethod(paymentMethodRaw);
        const paymentMethod = suppliedPaymentMethod === null
          ? null : suppliedPaymentMethod || matchedType?.paymentMethod || "";
        const amountRaw = getCell(cells, columns.amount);
        const amount = spreadsheetAmount(amountRaw);
        const remarks = String(getCell(cells, columns.remarks) || "").trim();
        const errors = [];
        if (!matchedType) errors.push(expenseTypeRaw ? "Active expense type not found; add or activate it under Expense type maintenance" : "Expense type is required");
        if (!month) errors.push("Month is invalid");
        if (!year || year < 1900) errors.push("Year must be four digits");
        if (!cutoff) errors.push("Pay Cutoff must be 15 or 30");
        if (paymentMethod === null) errors.push("Payment Method must be By cash or By credit card");
        if (!String(amountRaw == null ? "" : amountRaw).trim() || !Number.isFinite(amount) || amount < 0) errors.push("Amount must be zero or greater");
        if (remarks.length > 500) errors.push("Remarks may not exceed 500 characters");
        return {
          rowNumber, expenseTypeRaw, expenseTypeId: matchedType?.id || "",
          expenseTypeName: matchedType?.name || "", monthRaw,
          month: month ? `${year || 2000}-${String(month).padStart(2, "0")}` : "",
          monthName: month ? new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(2000, month - 1, 1)) : "",
          year, yearRaw, cutoffRaw, cutoff, paymentMethodRaw, paymentMethod, amountRaw, amount, remarks, errors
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
      paymentMethod: row.paymentMethod,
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
    const existingCardImage = kind === "card" ? cardImageSource(record) : "";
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
          <div class="form-field full"><label for="cardImage">Card image (optional)</label><div class="card-image-upload"><div class="card-image-preview">${existingCardImage ? `<img id="card-image-preview" src="${escapeHtml(existingCardImage)}" alt="Current card image">` : '<img id="card-image-preview" alt="Card image preview" hidden><span id="card-image-placeholder">No image selected</span>'}</div><div class="card-image-upload-controls"><input id="cardImage" type="file" accept="image/jpeg,image/png,image/webp"><small class="form-help">JPEG, PNG, or WebP. Resized before saving. Use card artwork or a logo, not a photo showing full card details.</small>${existingCardImage ? '<label class="card-image-remove"><input id="remove-card-image" type="checkbox"> Remove current image</label>' : ""}</div></div></div>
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
    modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><div><h2 id="modal-title">${config.title}</h2><p>${config.intro}</p></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div><form class="modal-form" id="record-form"><div class="form-grid">${config.fields}</div><div class="form-actions">${editing ? `<button type="button" class="delete-button" data-delete="${kind}" data-id="${escapeHtml(record.id)}">Delete ${kind}</button>` : "<span></span>"}<div class="form-actions-right"><button type="button" class="button" data-close-modal>Cancel</button><button type="submit" class="button primary">${config.submit}</button></div></div></form></section></div>`;
    modalRoot.querySelectorAll("[data-close-modal]").forEach((button) => button.addEventListener("click", closeModal));
    const modalDelete = modalRoot.querySelector("[data-delete]");
    if (modalDelete) modalDelete.addEventListener("click", () => deleteRecord(kind, record.id));
    let uploadedCardImage = existingCardImage;
    let cardImagePreparing = false;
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
      const imageInput = modalRoot.querySelector("#cardImage");
      const imagePreview = modalRoot.querySelector("#card-image-preview");
      const imagePlaceholder = modalRoot.querySelector("#card-image-placeholder");
      const removeImageInput = modalRoot.querySelector("#remove-card-image");
      const showCardImage = (image) => {
        imagePreview.src = image || "";
        imagePreview.hidden = !image;
        if (imagePlaceholder) imagePlaceholder.hidden = Boolean(image);
      };
      imageInput.addEventListener("change", async () => {
        const file = imageInput.files[0];
        if (!file) return;
        cardImagePreparing = true;
        imageInput.disabled = true;
        try {
          const resizedImage = await resizeCardImage(file);
          if (modalRoot.querySelector("#cardImage") !== imageInput) return;
          uploadedCardImage = resizedImage;
          if (removeImageInput) removeImageInput.checked = false;
          showCardImage(uploadedCardImage);
        } catch (error) {
          toast(error instanceof Error ? error.message : "Could not prepare the selected image.", true);
          imageInput.value = "";
        } finally {
          cardImagePreparing = false;
          imageInput.disabled = false;
        }
      });
      if (removeImageInput) removeImageInput.addEventListener("change", () => {
        uploadedCardImage = removeImageInput.checked ? "" : existingCardImage;
        showCardImage(uploadedCardImage);
      });
    }
    modalRoot.querySelector("#record-form").addEventListener("submit", (event) => {
      event.preventDefault();
      if (!event.currentTarget.reportValidity()) return;
      if (kind === "card" && cardImagePreparing) {
        toast("Please wait for the card image to finish preparing.", true);
        return;
      }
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
        data.image = modalRoot.querySelector("#remove-card-image")?.checked ? "" : uploadedCardImage;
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
        const month = `${monthlySheetYear}-01`;
        const firstAmount = document.querySelector(`[data-month-edit="amountDue"][data-card-id="${defaultCardId}"][data-month="${month}"]`);
        firstAmount?.focus();
        firstAmount?.scrollIntoView({ block: "center", inline: "center" });
      }
      if (action === "export-monthly-csv") exportMonthlyCsv();
      if (action === "download-salary-template") downloadSalaryTemplate();
      if (action === "select-salary-file") document.getElementById("salary-import-file")?.click();
      if (action === "commit-salary-import") commitSalaryUpload();
      if (action === "add-expense") openExpenseForm();
      if (action === "clear-expenses") deleteAllExpenses();
      if (action === "copy-expenses") openExpenseCopyForm();
      if (action === "add-expense-type") openExpenseTypeForm();
      if (action === "download-expense-template") openExpenseTemplateOptions();
      if (action === "download-expense-type-template") downloadExpenseTypeTemplate();
      if (action === "select-expense-file") document.getElementById("expense-import-file")?.click();
      if (action === "select-expense-type-file") document.getElementById("expense-type-import-file")?.click();
      if (action === "commit-expense-import") commitExpenseUpload();
      if (action === "commit-expense-type-import") commitExpenseTypeUpload();
      if (action === "cancel-expense-import") {
        expenseImportState = null;
        render();
      }
      if (action === "cancel-expense-type-import") {
        expenseTypeImportState = null;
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
    document.querySelectorAll("[data-expense-type-toggle]").forEach((button) => button.addEventListener("click", () => toggleExpenseType(button.dataset.expenseTypeToggle)));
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
    const expenseTypeFile = document.getElementById("expense-type-import-file");
    if (expenseTypeFile) expenseTypeFile.addEventListener("change", () => {
      const file = expenseTypeFile.files[0];
      expenseTypeFile.value = "";
      processExpenseTypeUpload(file);
    });
    const expenseTypeSearchInput = document.getElementById("expense-type-search");
    if (expenseTypeSearchInput) expenseTypeSearchInput.addEventListener("input", () => {
      const selectionStart = expenseTypeSearchInput.selectionStart;
      const selectionEnd = expenseTypeSearchInput.selectionEnd;
      expenseTypeSearch = expenseTypeSearchInput.value;
      sessionStorage.setItem("ledgerly.expense-type-search", expenseTypeSearch);
      render();
      const replacement = document.getElementById("expense-type-search");
      if (replacement) {
        replacement.focus();
        replacement.setSelectionRange(selectionStart, selectionEnd);
      }
    });
    const expenseTypeStatusFilter = document.getElementById("expense-type-status");
    if (expenseTypeStatusFilter) expenseTypeStatusFilter.addEventListener("change", () => {
      expenseTypeStatus = expenseTypeStatusFilter.value;
      sessionStorage.setItem("ledgerly.expense-type-status", expenseTypeStatus);
      render();
    });
    const expenseTypeCutoffFilter = document.getElementById("expense-type-cutoff");
    if (expenseTypeCutoffFilter) expenseTypeCutoffFilter.addEventListener("change", () => {
      expenseTypeCutoff = expenseTypeCutoffFilter.value;
      sessionStorage.setItem("ledgerly.expense-type-cutoff", expenseTypeCutoff);
      render();
    });
    const expenseTypePaymentMethodFilter = document.getElementById("expense-type-payment-method");
    if (expenseTypePaymentMethodFilter) expenseTypePaymentMethodFilter.addEventListener("change", () => {
      expenseTypePaymentMethod = expenseTypePaymentMethodFilter.value;
      sessionStorage.setItem("ledgerly.expense-type-payment-method", expenseTypePaymentMethod);
      render();
    });
    document.querySelectorAll("[data-expense-type-sort]").forEach((button) => button.addEventListener("click", () => {
      if (expenseTypeSortBy === button.dataset.expenseTypeSort) {
        expenseTypeSortDirection = expenseTypeSortDirection === "asc" ? "desc" : "asc";
      } else {
        expenseTypeSortBy = button.dataset.expenseTypeSort;
        expenseTypeSortDirection = "asc";
      }
      sessionStorage.setItem("ledgerly.expense-type-sort-by", expenseTypeSortBy);
      sessionStorage.setItem("ledgerly.expense-type-sort-direction", expenseTypeSortDirection);
      render();
    }));
    const expenseMonthFilter = document.getElementById("expense-report-month");
    if (expenseMonthFilter) expenseMonthFilter.addEventListener("change", () => {
      expenseReportMonth = expenseMonthFilter.value;
      sessionStorage.setItem("ledgerly.expense-report-month", expenseReportMonth);
      renderPreservingFocus("expense-report-month");
    });
    const expenseYearFilter = document.getElementById("expense-report-year");
    if (expenseYearFilter) expenseYearFilter.addEventListener("change", () => {
      expenseReportYear = Number(expenseYearFilter.value);
      sessionStorage.setItem("ledgerly.expense-report-year", String(expenseReportYear));
      render();
    });
    const expenseCutoffFilter = document.getElementById("expense-report-cutoff");
    if (expenseCutoffFilter) expenseCutoffFilter.addEventListener("change", () => {
      expenseReportCutoff = expenseCutoffFilter.value;
      sessionStorage.setItem("ledgerly.expense-report-cutoff", expenseReportCutoff);
      render();
    });
    const expensePaymentMethodFilter = document.getElementById("expense-report-payment-method");
    if (expensePaymentMethodFilter) expensePaymentMethodFilter.addEventListener("change", () => {
      expenseReportPaymentMethod = expensePaymentMethodFilter.value;
      sessionStorage.setItem("ledgerly.expense-report-payment-method", expenseReportPaymentMethod);
      render();
    });
    const expenseListAccordion = document.querySelector("[data-expense-list-accordion]");
    if (expenseListAccordion) expenseListAccordion.addEventListener("toggle", () => {
      expenseListExpanded = expenseListAccordion.open;
      sessionStorage.setItem("ledgerly.expense-list-expanded", String(expenseListExpanded));
    });
    const overviewExpenseDashboard = document.querySelector("[data-overview-expense-dashboard]");
    if (overviewExpenseDashboard) overviewExpenseDashboard.addEventListener("toggle", () => {
      overviewExpenseDashboardExpanded = overviewExpenseDashboard.open;
      sessionStorage.setItem("ledgerly.overview-expense-dashboard-expanded", String(overviewExpenseDashboardExpanded));
    });
    document.querySelectorAll("[data-dashboard-accordion]").forEach((accordion) => accordion.addEventListener("toggle", () => {
      const key = accordion.dataset.dashboardAccordion;
      dashboardAccordionExpanded[key] = accordion.open;
      sessionStorage.setItem(`ledgerly.dashboard-accordion-${key}`, String(accordion.open));
    }));
    const expenseTypesAccordion = document.querySelector("[data-expense-types-accordion]");
    if (expenseTypesAccordion) expenseTypesAccordion.addEventListener("toggle", () => {
      expenseTypesListExpanded = expenseTypesAccordion.open;
      sessionStorage.setItem("ledgerly.expense-types-list-expanded", String(expenseTypesListExpanded));
    });
    document.querySelectorAll("[data-expense-sort]").forEach((button) => button.addEventListener("click", () => {
      if (expenseSortBy === button.dataset.expenseSort) {
        expenseSortDirection = expenseSortDirection === "asc" ? "desc" : "asc";
      } else {
        expenseSortBy = button.dataset.expenseSort;
        expenseSortDirection = "asc";
      }
      sessionStorage.setItem("ledgerly.expense-sort-by", expenseSortBy);
      sessionStorage.setItem("ledgerly.expense-sort-direction", expenseSortDirection);
      render();
    }));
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
    const dashboardMonthInput = document.getElementById("dashboard-month");
    if (dashboardMonthInput) dashboardMonthInput.addEventListener("change", () => {
      overviewMonth = dashboardMonthInput.value;
      periodMonth = `${overviewYear}-${overviewMonth}`;
      sessionStorage.setItem("ledgerly.overview-month", overviewMonth);
      renderPreservingFocus("dashboard-month");
    });
    const dashboardPaymentMethodFilter = document.getElementById("dashboard-payment-method");
    if (dashboardPaymentMethodFilter) dashboardPaymentMethodFilter.addEventListener("change", () => {
      expenseReportPaymentMethod = dashboardPaymentMethodFilter.value;
      sessionStorage.setItem("ledgerly.expense-report-payment-method", expenseReportPaymentMethod);
      render();
    });
    const monthInputs = ["transaction-month", "payment-month"].map((elementId) => document.getElementById(elementId)).filter(Boolean);
    monthInputs.forEach((input) => input.addEventListener("change", () => {
      periodMonth = input.value;
      renderPreservingFocus(input.id);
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
      overviewYear = Number(yearInput.value);
      periodMonth = `${overviewYear}-${overviewMonth}`;
      sessionStorage.setItem("ledgerly.overview-year", String(overviewYear));
      render();
    });
    const dashboardChartCardFilter = document.getElementById("dashboard-chart-card-filter");
    if (dashboardChartCardFilter) dashboardChartCardFilter.addEventListener("change", () => {
      dashboardChartCardFilterId = dashboardChartCardFilter.value;
      if (dashboardChartCardFilterId) sessionStorage.setItem("ledgerly.dashboard-chart-card-filter", dashboardChartCardFilterId);
      else sessionStorage.removeItem("ledgerly.dashboard-chart-card-filter");
      render();
    });
    document.querySelectorAll(".credit-use-pie").forEach((pie) => {
      const panel = pie.closest('[data-dashboard-accordion="credit-limit"]');
      if (!panel) {
        console.error("Could not find the credit-limit panel for its pie chart.");
        return;
      }
      const setZoom = (zoomLevel) => {
        pie.dataset.zoomLevel = String(zoomLevel);
        pie.setAttribute("aria-label", `${pie.dataset.tooltip}. Current zoom: ${zoomLevel}x. Click to switch zoom level.`);
        panel.classList.toggle("credit-limit-zoom-active", Boolean(panel.querySelector('.credit-use-pie[data-zoom-level="2"]')));
      };
      pie.addEventListener("click", () => {
        const currentLevel = Number(pie.dataset.zoomLevel);
        setZoom(currentLevel === 2 ? 1.5 : 2);
      });
      pie.addEventListener("pointerleave", () => setZoom(1));
      pie.addEventListener("blur", () => setZoom(1));
      pie.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          pie.click();
        }
      });
    });
    document.querySelectorAll(".chart-month-group").forEach((group) => {
      const panel = group.closest('[data-dashboard-accordion="due-payment"]');
      if (!panel) {
        console.error("Could not find the due/payment panel for its month chart.");
        return;
      }
      const setZoom = (zoomLevel) => {
        group.dataset.zoomLevel = String(zoomLevel);
        group.setAttribute("aria-label", `${group.dataset.tooltip}. Current zoom: ${zoomLevel}x. Click to switch zoom level.`);
        panel.classList.toggle("dashboard-chart-zoom-active", Boolean(panel.querySelector('.chart-month-group[data-zoom-level="2"]')));
      };
      group.addEventListener("click", () => {
        const currentLevel = Number(group.dataset.zoomLevel);
        setZoom(currentLevel === 2 ? 1.5 : 2);
      });
      group.addEventListener("pointerleave", () => setZoom(1));
      group.addEventListener("blur", () => setZoom(1));
      group.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          group.click();
        }
      });
    });
    const dashboardChartSort = document.getElementById("dashboard-chart-sort");
    if (dashboardChartSort) dashboardChartSort.addEventListener("change", () => {
      dashboardChartSortBy = ["month", "paid", "due"].includes(dashboardChartSort.value) ? dashboardChartSort.value : "due";
      sessionStorage.setItem("ledgerly.dashboard-chart-sort", dashboardChartSortBy);
      render();
    });
    const creditLimitSort = document.getElementById("credit-limit-sort");
    if (creditLimitSort) creditLimitSort.addEventListener("change", () => {
      creditLimitSortBy = ["sortNo", "limit", "due", "payment"].includes(creditLimitSort.value)
        ? creditLimitSort.value : "sortNo";
      sessionStorage.setItem("ledgerly.credit-limit-sort", creditLimitSortBy);
      renderPreservingFocus("credit-limit-sort");
    });
    const dashboardChartMonthFilterSelect = document.getElementById("dashboard-chart-month-filter");
    if (dashboardChartMonthFilterSelect) dashboardChartMonthFilterSelect.addEventListener("change", () => {
      dashboardChartMonthFilter = dashboardChartMonthFilterSelect.value;
      if (dashboardChartMonthFilter === "all") sessionStorage.removeItem("ledgerly.dashboard-chart-month-filter");
      else sessionStorage.setItem("ledgerly.dashboard-chart-month-filter", dashboardChartMonthFilter);
      renderPreservingFocus("dashboard-chart-month-filter");
    });
    const dashboardLineChartCardFilter = document.getElementById("dashboard-line-chart-card-filter");
    if (dashboardLineChartCardFilter) dashboardLineChartCardFilter.addEventListener("change", () => {
      dashboardLineChartCardFilterId = dashboardLineChartCardFilter.value;
      if (dashboardLineChartCardFilterId) sessionStorage.setItem("ledgerly.dashboard-line-chart-card-filter", dashboardLineChartCardFilterId);
      else sessionStorage.removeItem("ledgerly.dashboard-line-chart-card-filter");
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
      monthlySheetYear = Number(value);
      sessionStorage.setItem("ledgerly.monthly-sheet-year", String(monthlySheetYear));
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
