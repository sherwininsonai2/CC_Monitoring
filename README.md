# Ledgerly — Credit Card Monitor

A lightweight credit-card finance dashboard that runs in a web browser and stores each signed-in user's records in Firebase Cloud Firestore.

## Open the app

Serve the project through Firebase Hosting (see **Firebase setup** below). The app uses Firebase Authentication and Firestore, so it cannot be opened directly with `file://`. Spreadsheet, OCR, and Firebase SDK libraries are loaded from public CDNs and need internet access.

## Features

The Transactions, Import statement, and Payments pages are temporarily hidden. Existing records remain saved and continue to be included in balances and reports.

- Record monthly household expenses by type, month, year, 15th/30th cutoff, and payment method (By cash or By credit card). The Add monthly expense form alphabetizes expense types, can filter them by default cutoff, and prefills payment method from the selected type when available. The expense list displays payment method, is collapsible, can be filtered by cutoff, and can be sorted by expense type, cutoff, or amount. The selected report month and year are remembered for the browser session. Its dashboard shows Income, Expenses, and Monthly net in that order. Net status is based on expenses as a share of monthly income: healthy below 60%, watch from 60% to under 80%, and critical at 80% or higher or when expenses exceed income. Overview shows income, expenses, and monthly net; monthly reports use separate Year and Month dropdowns, remembered for the browser session independently from the Monthly credit card sheet. In Monthly report mode, Overview also shows all-card credit due, credit payments, and due-minus-payment totals for the selected month, without a card filter. The Overview date-basis selector was removed. Manage free-text expense types, optional decimal default amounts, default pay cutoffs, optional payment methods (By cash or By credit card), and active/inactive status on the Expense types submenu under Monthly expenses. The Expense types page supports name, status, and pay cutoff filters, sorting, and a collapsible list. A type's default amount and cutoff prefill new expense entries. Bulk-upload expense types from Excel or CSV with `Expense Type`, `Default Amount`, `Pay Cutoff`, and optional `Payment Method` columns; accepted payment-method values are By cash and By credit card. Matching names update their defaults and payment method when the column is present; older files without the payment-method column remain supported. New names are added as active, and existing active statuses are preserved. The downloadable expense-type `.xlsx` template includes dropdowns for 15/30 Pay Cutoff and payment method. Monthly expenses can be uploaded with an optional `Payment Method` column; the monthly expense `.xlsx` template includes a By cash/By credit card dropdown prefilled from each expense type's maintenance default. Expense types and all non-expense records are preserved when using Delete all expenses; that action requires confirmation.
- Copy expenses using source year, month, and cutoff dropdowns, then choose one or more destination months in a checkbox dropdown and a destination year. Copied entries retain their cutoff and payment method, existing destination entries are preserved, and exact duplicates by expense type, cutoff, payment method, amount, and remarks are skipped per destination month.
- Expense type maintenance can be sorted by payment method and filtered by By cash, By credit card, or types with no default method; the filter selection is remembered for the browser session.
- The monthly expense Excel download offers All cutoffs, including active expense types configured for either the 15th or 30th; each included type keeps its maintenance cutoff in the workbook.
- Monthly expenses can be filtered by payment method. The expense and filtered-net dashboard tiles use the same month, cutoff, and payment-method filters as the expense list; income remains the full selected month's income. Overview's monthly/yearly expenses dashboard shares the same payment-method selection, and its filtered expense/net amounts reflect that method.
- Month selectors keep keyboard focus after updating results, so you can continue moving through months with the arrow keys without reopening the dropdown.
- Overview's income/expense dashboard and credit card totals share one collapsible accordion. Report-period and payment-method filters remain outside the accordion for quick access. The monthly due/payment chart, credit-limit usage, and payment-vs-due trend are separate accordions; the month-over-month credit due chart is nested within the payment-vs-due trend. Accordion states are remembered for the browser session.
- On the Overview monthly credit totals, color the due-minus-payment balance by unpaid share: healthy below 60%, watch from 60% to under 80%, and critical at 80% or higher. A paid-in-full month is healthy.
- Maintain credit cards, an editable sort number, statement day, days from statement to payment due, limits, last four digits, an optional resized card image, and a 15th/30th payroll payment-day tag. Cards are ordered by ascending sort number in My cards and the monthly sheet. Card images are saved with the card record in the signed-in user's Firestore data; use artwork or a logo, never an image showing full card details. The payroll tag is a reminder only; the payment due date is calculated from the statement date and offset, and the app does not schedule payments.
- Maintain people and record multiple salary entries per person and cutoff, categorized as regular salary, bonus, adjustment, 13th month, or other, with optional remarks. Filter People & income by year, month, and person; Salary entries shows the total for the filtered entries. Download the Excel salary template to upload entries in bulk; it provides separate Month and Year dropdowns, plus dropdowns for person, received date, pay cutoff, and category. Received date defaults to the 15th or month-end based on the cutoff. Cutoff amounts can vary month to month; optional usual salary is reference only.
- Record card charges with purchase, statement, and due dates.
- Import card transactions from Excel (`.xlsx`, `.xls`) or CSV files. Choose the date, merchant, amount, and optional post/due-date columns, then review and correct rows before importing.
- Import image or PDF card statements with in-browser OCR as a fallback; verify recognized sale/post dates, descriptions, and amounts before importing.
- Record payments and associate charges/payments with a person.
- Calculate outstanding balances as recorded charges minus recorded payments.
- View monthly or yearly spending reports, including purchase-date, statement-date, and due-date totals.
- Compare monthly card amount-due and payment totals in a grouped bar chart and a line graph, with paid-versus-due percentages and exact values plus the unpaid gap on hover/focus. Paid coverage badges use red below 60%, amber from 60% to under 80%, green at 80% or higher, and neutral gray when there is no amount due. The grouped bar chart always shows all 12 months of the selected year; its months can be shown in calendar order or ranked by amount due or payments, and filtered to a month or all months. Hover/focus a month group to zoom to 1.5×; click once for 2×, click again for 1.5×, and move outside to reset to 1×. The line graph shows all 12 months of the selected report year in both monthly and yearly report modes. Each graph has its own all-cards or per-card filter, saved for the current browser session. The Credit limit vs actual use card list compares each card's amount due for Overview's selected report month and year with that card's limit; the percentage uses monthly due, not the remaining balance after payments. Sort cards by credit limit, monthly due, payment, or card sort number; amount-based sorts are highest first and card sort number is ascending. The sort choice is saved for the current browser session. Hover or focus a pie to enlarge it to 1.5× and reveal exact due, limit, utilization, and payment details. Click once to zoom to 2×, click again to return to 1.5×, and move outside the pie to return to 1×. Its center shows the compact payment amount. Colors show utilization: green below 60%, amber from 60% through 80%, red above 80%, and dark red when over limit.
- Overview includes compact color legends for the income/expense and credit-total metric cards, donut utilization levels, and the paid-coverage badges on the Monthly due vs payment chart.
- The Payment vs due amount by month line graph includes period totals, overall paid coverage, and a month-by-month table of amount due, payments, remaining gap, and paid percentage. Summary and detail follow the graph's all-card or per-card filter.
- The Overview also charts month-over-month changes in credit amount due, with red increases, green decreases, exact amount and percentage changes, and a comparison table. The first displayed month is compared with the month before the range; percentage change is unavailable when that prior month's due is zero.
- View all 12 months in a spreadsheet-style card summary with due dates, billed amounts, payments, and estimated remaining amounts; export the sheet as a CSV for Excel.
- Filter the monthly card sheet by card name with a searchable single-select dropdown; its report-year and payroll-day filters are searchable dropdowns too. The selected card filter is kept in browser session storage across refreshes in the same session, and totals/export follow the selected card.
- Due dates turn green and their warning icon is hidden when a payment is recorded for that billing cycle, including payments made before or after the due date. On the monthly sheet, due-date status backgrounds wrap only the date; summary amount-due, payment, and balance values have blue, green, and yellow backgrounds respectively.
- Open the compact monthly card and salary sheets positioned at the current month, while keeping the January–December column order and preserving your horizontal position during sheet edits. The Monthly credit card sheet's selected year and months are remembered independently for the browser session. Use the monthly sheet checkbox to show or hide the selected-month total columns; this choice is remembered for the current browser session.
- Switch the monthly credit-card sheet between editable entry mode and a compact, read-only view of card details by month; the selected mode is remembered for the current browser session. View mode hides salary details and entry controls.
- View salary totals by month on the monthly sheet, filtered by All, 15th, or 30th; All shows both salary cutoffs and all cards, while a selected cutoff shows its salary and tagged cards (untagged cards remain visible). The cutoff defaults to the 15th from the 1st–15th and the 30th afterward. Recorded income is reflected in the dashboard.
- Change the display currency from the top bar; PHP is the default.

## Data and privacy

Records are stored in Cloud Firestore under the signed-in user's Firebase UID. Firestore security rules restrict each active account to its own data and check a server-managed access record, so deactivation blocks Firestore access and signs out open app sessions as well as preventing future sign-ins. An administrator can create active accounts and deactivate accounts; users cannot self-register. An administrator account is a Firebase Authentication user with the `admin` custom claim, which is granted using the trusted Admin SDK bootstrap script—not from browser code. Passwords are managed by Firebase Authentication. A password reset link is available on the sign-in screen.

Every account also needs a `userAccess/{uid}` Firestore document with `active: true`. The admin bootstrap and account-creation function create this record; for an account that already existed, an administrator must enable it through **Accounts**. If sign-in succeeds but data loading is denied, check that `firestore.rules` is deployed to the same Firebase project configured in `firebase-config.js` and that the signed-in user's access record is active. Do not grant users client-side writes to `userAccess` or loosen the owner-only rules.

The first time an account signs in with empty cloud storage, the app offers to migrate existing records from this browser's local storage. Migration copies the data to Firestore and leaves the local browser copy untouched. Other devices do not automatically import browser-local records.

This app does not connect to banks or submit payments; it is a manual tracking tool. For your safety, enter only a card nickname and its last four digits—never a full card number, security code, or PIN.

## Firebase setup

1. Register a **Web app** in your Firebase project and place its `firebaseConfig` values in `firebase-config.js`. Firebase web configuration is visible to users; never put a service-account key or other private credential in that file.
2. In Firebase Console, enable **Authentication → Email/Password**, and create a **Cloud Firestore** database.
3. Install Node.js 20, the Firebase CLI, and the Google Cloud CLI (`gcloud`), then sign in:

   ```powershell
   npm install -g firebase-tools
   firebase login
   firebase use --add
   ```

   Select your project when prompted. Cloud Functions deployment requires a Firebase project on the Blaze billing plan. For local testing at `http://127.0.0.1:8765`, add `127.0.0.1` to **Authentication → Settings → Authorized domains** (add `localhost` too if you use that hostname).
4. Deploy the Firestore ownership rules, account-management functions, and web app:

   ```powershell
   firebase deploy --only firestore:rules,functions,hosting
   ```

5. Create the first administrator in **Firebase Console → Authentication → Users**. From the `functions` folder, install its dependencies, authenticate the Firebase Admin SDK with Google Application Default Credentials, and set the project ID and administrator claim. Run these commands in the same PowerShell window:

   ```powershell
   cd functions
   npm install
   gcloud auth application-default login
   $env:GCLOUD_PROJECT = "sherwin-ai"
   node scripts/set-admin.js --email admin@example.com
   ```

   Replace `admin@example.com` with the email of an account that already exists in Firebase Authentication. The Google account used by `gcloud auth application-default login` must have permission to manage Firebase Authentication users and write to Firestore in this project. Sign out and back in after assigning the claim. Keep the administrator password and cloud credentials private. Accounts with the admin claim are protected from being disabled in the app; manage those accounts through trusted Firebase Console/Admin SDK access.
6. Sign in as that administrator and use **Accounts** to create active accounts or activate/deactivate existing accounts. The administrator sets an initial temporary password; share it securely and have the user change it after signing in. Account creation and status changes run through admin-claim-protected Cloud Functions.

For production, restrict the Firebase API key to your app's authorized domains and the APIs it needs. The Firestore rules intentionally grant users access only to documents beneath their own UID; do not replace them with open/test rules.

Spreadsheet files and OCR both run in-browser; the statement file and extracted transaction data are not uploaded. Excel support and the PDF/OCR libraries are downloaded from public CDN URLs when first needed, so internet access is required on first use. For spreadsheets, map purchase date, description, and amount; optional post and due date columns can also be mapped. Excel date cells and common date strings are supported; choose month/day or day/month for ambiguous text dates. Review the preview before importing. OCR is approximate and remains available as a fallback; for the supported image statement layout, sale date maps to purchase date and post date is retained separately. Where available, the final peso-amount column is used. Set the app currency to match imported amounts; changing display currency does not convert them.

For each card, set the statement day and the number of days after the statement date that payment is due. Due dates are calculated using the calendar month and can fall in the following month. Existing cards with only a saved due day receive an estimated days-after value when edited; confirm that estimate with the card issuer.

The balance is calculated from recorded charges or monthly amounts minus recorded payments. Monthly interest is shown as a reference only and does not affect the balance. The balance does not include fees, refunds, or pending bank transactions.

The monthly card sheet shows a single card total and combined payment for each month. If no direct monthly value has been entered, it uses dated transactions due that month and payments made that month as the starting values.

You can skip daily transactions and enter one monthly card amount and one combined monthly payment per card directly in the Jan–Dec sheet, along with a due date and optional interest reference. The dashboard links directly to this workflow and defaults to monthly due-date totals. The sheet calculates each month's balance as amount − payment and shows separate all-card monthly totals for amount due, payments, and balance. Interest is displayed separately for reference and does not affect balances. A value entered directly in a card/month cell replaces the dated transaction or payment total for that card/month in balance calculations.

Salary is recorded as actual amounts per person and month: the 15th cutoff covers days 1–15, and the 30th cutoff covers day 16 through the end of that month. The second cutoff uses the calendar month's last day (including February 28 or 29). Multiple entries can be recorded per cutoff, including bonuses, adjustments, and 13th-month pay; each entry can include optional remarks. A person's usual monthly salary is optional reference information and is not used to calculate income reports.
