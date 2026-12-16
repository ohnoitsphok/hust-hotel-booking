# HUST Hotel Booking Web System — Workflow & Function Reference

Single-file web application in [index.html](index.html) (Tailwind CSS Play CDN + Vanilla JS + `localStorage`) with unit tests in [tests/availability.test.js](tests/availability.test.js).

---

## 1. System Workflow

```text
Page Load
  └─ loadState() ──(empty/corrupt)──> buildSeedData() ──> localStorage["hust_hotel_booking_v1"]
  └─ runStep2Check(false) ──> checkAvailabilityRange() ──> calculateNightAvailability()
  └─ render() ──> renderNavigation() + active tab renderer

Guest / Agent Booking Flow (≤ 5 Steps)
  1. Search inputs (#step1-form) or applyPreset()
  2. runStep2Check() computes per-night Sellable = T + min(D, floor(p% × Total))
     ├─ Shortfall ──> applyAlternative() or joinWaitlistFromSearch()
     └─ Available ──> selectRoomAndRate() or selectRateTier() ──> Step 4 Checkout
  3. syncDraftInputs() + checkBlacklist() + maskCardNumber() (****-XXXX)
  4. submitBooking() acquires bookingMutex, re-verifies Step 2, saves booking, opens openEmailVoucherModal()

Staff / Reception / Manager Loop
  ├─ Staff: reconfirmBooking(), openModifyModal() -> confirmModifyBooking() (re-checks Step 2),
  │         openCancelModal() -> confirmCancelBooking() (BR-10 fee + BR-07 waitlist alert),
  │         simulate1800Cutoff(), sendReconfirmReminders(), convertWaitlistToBooking()
  ├─ Reception: logReceptionEvent('walkin' | 'early' | 'overstay' | 'noshow')
  └─ Manager/Admin: saveRoomInventory(), savePolicySettings(), toggleAgentStatus(), runConcurrencyTest50()
```

---

## 2. Global Variables & Constants (`index.html`)

| Variable | Type | Purpose & Usage |
|---|---|---|
| `I18N` | `const Object` | Bilingual UI dictionary (`en`, `vi`) read by `t(path, vars)` for roles, nav, booking steps, OTA labels, staff desk, reception, and manager console. |
| `STORAGE_KEY` | `const String` | `localStorage` key `'hust_hotel_booking_v1'` used by `loadState()` and `saveState()`. |
| `ROOM_META` | `const Object` | Static room metadata (`Standard`, `Superior`, `Deluxe`, `Suite`) with `areaSqm`, `bedEn`/`bedVi`, and `viewEn`/`viewVi` displayed in `renderBookingFlow()`. |
| `state` | `let Object` | Persistent hotel state loaded via `loadState()`: `{ policies, roomTypes, nightlyLedger, agents, bookings, waitlist, blacklist, receptionMetrics, auditLogs }`. |
| `ui` | `let Object` | Ephemeral UI session state: `{ lang, role, tab, wizardStep, search, availabilityCheck, bookingDraft, staffFilter, receptionDate, densityRoomType, sc02Result, sc02Running }`. |
| `bookingMutex` | `const AsyncMutex` | Shared mutex lock protecting `submitBooking()` against concurrent over-selling (`NFR-02`). |
| `CHECK_SVG` | `const String` | Reusable emerald (`#008234`) checkmark SVG snippet used in OTA rate cards, policy lists, and availability banners. |

**`ui` Sub-objects:**
- `ui.search`: `{ checkIn, nights, roomType, qty, guests, source }` (defaults to Table 9 scenario: `'2026-11-12'`, `3`, `'Standard'`, `15`, `30`, `'Online'`).
- `ui.bookingDraft`: `{ rateTier, specialRequest, guestName, registrantName, guestType, phone, email, address, paymentUnit, reservationType, guaranteeMethod, cardInput, depositAmount }`.
- `ui.staffFilter`: `{ query, date, status, sortBy }`.

---

## 3. Function Reference (`index.html`)

### State & Persistence
| Function | Purpose & Usage |
|---|---|
| `buildSeedData()` | Returns the initial Week 3 / Table 9 dataset (`policies`, 4 `roomTypes`, `nightlyLedger`, `agents`, 6 `bookings`, `waitlist`, `blacklist`, `receptionMetrics`, `auditLogs`). |
| `loadState()` | Reads and parses `localStorage['hust_hotel_booking_v1']`; falls back to `buildSeedData()` if missing or invalid. |
| `saveState()` | Serializes `state` into `localStorage['hust_hotel_booking_v1']`. |
| `resetDemoData()` | Restores `state` via `buildSeedData()`, resets `ui` wizard/search/SC-02 state, re-runs `runStep2Check(false, false)`, shows toast, and re-renders. |

### Utilities & Formatting
| Function | Purpose & Usage |
|---|---|
| `esc(v)` | Escapes `&`, `<`, `>`, `"`, and `'` for safe HTML template interpolation. |
| `t(path, vars = {})` | Looks up dot-path translation keys in `I18N[ui.lang]` and substitutes `{key}` placeholders. |
| `formatVND(num)` | Formats numbers with locale separators and ` ₫` suffix. |
| `nowStamp()` | Returns current local timestamp formatted as `YYYY-MM-DD HH:MM`. |
| `addDays(dateStr, days)` | Adds `days` to a `YYYY-MM-DD` UTC date string and returns `YYYY-MM-DD`. |
| `getDatesBetween(checkIn, nights)` | Generates an array of `nights` consecutive `YYYY-MM-DD` stay dates starting at `checkIn` (minimum 1). |
| `maskCardNumber(raw)` | Strips non-digits and returns `****-XXXX` using the last 4 digits (NFR-03 compliance; defaults to `****-0000`). |

### Core Availability, Blacklist & Concurrency Engine
| Function / Class | Purpose & Usage |
|---|---|
| `isBookingActiveStatus(status)` | Returns `true` for `'Confirmed'`, `'Pending Reconfirm'`, or `'Modified'`. |
| `getDefaultNightlyStats(roomTypeId, dateStr, total)` | Computes deterministic fallback occupancy/adjustment baseline for dates outside `2026-11-12..14`. |
| `calculateNightAvailability(targetState, roomTypeId, dateStr, excludeBookingNo = null)` | Computes Step 2 metrics for one room type and date: `T = total - outOfOrder - occupied - booked`, `D = uncertain + cancelled + earlyCheckout`, `cap = floor(p% * total)`, `sellable = T + min(D, cap)`. Includes active bookings and active `Allotment` quotas; optionally skips `excludeBookingNo` during modifications. |
| `checkAvailabilityRange(targetState, roomTypeId, checkIn, nights, qty, excludeBookingNo = null)` | Runs `calculateNightAvailability` across all stay nights; returns `{ available, minSellable, maxShortfall, breakdown }`. |
| `checkBlacklist(targetState, { name, phone, email })` | Matches guest name (case-insensitive), phone (ignoring spaces), or email (case-insensitive) against `targetState.blacklist`; returns matching entry or `null`. |
| `addAuditLog(actor, action, detail)` | Prepends an entry to `state.auditLogs` (capped at 80 entries). |
| `nextBookingNo()` | Scans `state.bookings` and returns the next sequential ID (`BK-2026-XXXX`). |
| `AsyncMutex` (`runExclusive(task)`) | Promise-queue mutex ensuring sequential atomic execution for concurrent reservation checks (`bookingMutex`, `SC-02`). |

### Navigation & Guest Booking Flow
| Function | Purpose & Usage |
|---|---|
| `setLang(lang)` | Sets `ui.lang` (`'en'` or `'vi'`) and re-renders. |
| `setRole(role)` | Switches `ui.role` (`guest`, `agent`, `staff`, `receptionist`, `manager`, `admin`), switches to that role's primary tab, and re-renders. |
| `setTab(tab)` | Switches active view tab (`booking`, `staff`, `reception`, `manager`) and re-renders. |
| `applyPreset(preset)` | Loads `'table9'` (15 Standard, shortfall), `'lan'` (2 Standard, available), or `'blacklist'` (`Trịnh Quốc Bảo`) demo inputs and jumps to the relevant step. |
| `runStep2Check(shouldRender = true, readFromForm = true)` | Optionally reads `#step1-form` inputs into `ui.search`, updates `ui.availabilityCheck` via `checkAvailabilityRange()`, advances `ui.wizardStep` to ≥ 2, and renders if `shouldRender` is true. |
| `applyAlternative(type, value)` | Applies a Branch 3b suggestion (`'prefix'` nights, `'roomType'`, or `'date'`), re-runs Step 2 without DOM reads, and advances to Step 3 if available. |
| `joinWaitlistFromSearch()` | Validates `#wl-name` and `#wl-phone`, adds a `'Waiting'` record (`WL-2026-XX`) to `state.waitlist`, logs audit, saves, and renders. |
| `selectRateTier(tierId)` | Sets `ui.bookingDraft.rateTier` (`'standard'`, `'flex'`, `'vip'`) and re-renders. |
| `selectRoomAndRate(roomTypeId, rateTierId)` | Selects room type and rate tier in one click, runs Step 2 check, and scrolls either to Step 4 checkout (`#guest-checkout-card`) or to the shortfall panel (`#nightly-availability-card`). |
| `focusRoomNightlyTable(roomTypeId)` | Switches `ui.search.roomType`, recalculates Step 2 breakdown, renders, and scrolls to `#nightly-availability-card`. |
| `syncDraftInputs()` | Reads current Step 3/4 DOM inputs (`#inp-*`) into `ui.bookingDraft`. |
| `submitBooking(forceStaffOverride = false)` | Validates required `FR-02` fields, blocks blacklisted guests unless `forceStaffOverride` is true, acquires `bookingMutex`, re-verifies availability and Free Sale status, creates a `BK-2026-XXXX` booking with masked card (`NFR-03`) and `BR-05` reconfirm deadline, saves state, and opens `openEmailVoucherModal()`. |

### Reservation Staff Desk Actions
| Function | Purpose & Usage |
|---|---|
| `reconfirmBooking(bookingNo)` | Marks a booking `'Confirmed'` (`reconfirmed = true`), appends history, logs audit, saves, and renders. |
| `simulate1800Cutoff()` | Releases all active `'Non-guaranteed'` bookings arriving on `ui.staffFilter.date || '2026-11-12'` as `'Expired (18:00 Cutoff)'`, logs audit, refreshes Step 2, and notifies if waiting guests match (`BR-07`). |
| `sendReconfirmReminders()` | Appends `'Reminder Email Sent'` history entries to all active un-reconfirmed bookings, logs audit, and shows confirmation toast. |
| `openModifyModal(bookingNo)` | Opens the Modify Booking modal prefilled with the booking's current dates, room type, quantity, and reservation type. |
| `confirmModifyBooking(bookingNo)` | Reads modal fields, re-runs `checkAvailabilityRange(..., bookingNo)` excluding the current booking (`FR-15`), rejects with inline error if short, or updates rates/totals/status (`'Modified'`) and history. |
| `openCancelModal(bookingNo)` | Opens the Cancel Booking modal displaying the `BR-10` cancellation fee (`cancelFeePercent` for Guaranteed, `0` for Non-guaranteed). |
| `confirmCancelBooking(bookingNo, feeAmount)` | Sets status to `'Cancelled'`, records reason and fee in history, promotes matching `'Waiting'` waitlist entries to `'Notified'` (`BR-07`) when availability now fits, saves, and renders. |
| `convertWaitlistToBooking(wlId)` | Verifies current availability for waitlist entry `wlId`, converts it into a new `BK-2026-XXXX` booking (`status: 'Converted'`), saves, and opens `openEmailVoucherModal()`. |
| `addBlacklistEntry()` | Reads `#bl-new-*` inputs, prepends a new `BL-XX` entry to `state.blacklist`, logs audit, saves, and renders. |
| `removeBlacklistEntry(id)` | Removes blacklist entry `id` from `state.blacklist`, logs audit, saves, and renders. |

### Reception, Manager & Admin Actions
| Function | Purpose & Usage |
|---|---|
| `logReceptionEvent(type, bookingNo = null)` | Logs `'walkin'`, `'early'` (also increments `nightlyLedger.Standard[date].earlyCheckout` for Step 2 `D`), `'overstay'`, or marks `bookingNo` as `'No-Show'` (`BR-01`). |
| `saveRoomInventory()` | Saves `#inv-total-*`, `#inv-ooo-*`, and `#inv-price-*` per room type, logs audit, refreshes Step 2, and renders. |
| `savePolicySettings()` | Saves overbooking rate (`0–50%`), hold cutoff time, group/individual reconfirm days, and cancel fee (`0–100%`), refreshes Step 2, and renders. |
| `toggleAgentStatus(agentId)` | Toggles an agent contract between `'Active'` and `'Stopped'` (`BR-09`), logs audit, saves, and renders. |
| `runConcurrencyTest50()` | Fires 50 simultaneous 1-room requests via `Promise.all` through an isolated `AsyncMutex` against Night 3 (`2026-11-14 Standard`) and stores `ui.sc02Result` proving 0 oversold rooms (`SC-02`) within 3000 ms (`NFR-01`). |

### Modals, Toasts & View Renderers
| Function | Purpose & Usage |
|---|---|
| `openModal(html)` / `closeModal()` | Shows or hides `#modal-root` with `#modal-panel` content. |
| `openEmailVoucherModal(bookingNo)` | Renders the printable `FR-12` booking confirmation voucher for `bookingNo`. |
| `openHistoryModal(bookingNo)` | Renders the `FR-17` / `BR-06` audit and change timeline for `bookingNo`. |
| `showToast(message, type = 'info')` | Displays a 4.5-second status toast (`'success'`, `'error'`, `'info'`) in `#toast-container`. |
| `statusBadge(status)` | Returns localized status pill HTML for a booking or waitlist status. |
| `renderNavigation()` | Updates header labels, `VI / EN` toggle buttons, role selector, sidebar navigation, and scope note. |
| `renderRoomVisualSvg(roomId)` | Returns the inline architectural SVG thumbnail card for `roomId`. |
| `renderBookingFlow()` | Renders the active role's booking workflow (OTA 4-room catalog + sticky stay summary + 5-metric table for `Guest`, or structured Step 1–4 flow + overbooking breakdown for internal roles). |
| `renderStaffDesk()` | Renders the searchable/sortable booking table, `18:00` cutoff / reminder triggers, waitlist panel, and blacklist manager. |
| `renderReceptionView()` | Renders daily KPI cards and arrival/departure tables for `ui.receptionDate`. |
| `renderManagerConsole()` | Renders the 30-day November 2026 room density grid, room inventory editor, policy configurator, `SC-02` test panel, agent contracts, and audit log. |
| `render()` | Re-renders `renderNavigation()` and the active tab (`booking`, `staff`, `reception`, or `manager`) into `#app-content`. |

---

## 4. Unit Tests (`tests/availability.test.js`)

Run with Node.js (no external packages required):

```bash
node tests/availability.test.js
```

| Helper | Purpose & Usage |
|---|---|
| `grab(name)` | Extracts a top-level `    function <name>(...)` block from `index.html` into an isolated `vm` context. |
| `t(name, fn)` | Runs a test assertion and increments pass count or sets `process.exitCode = 1`. |
| `oracle(s)` | Independent reference formula implementing `T + min(D, floor(p% * total))` for 5,000-state fuzz testing. |
| `mk(o)` | Constructs a minimal state fixture `{ s, st }` for single-night availability tests. |
| `known(name, fn)` | Records expected known limitations (`N-08`: unclamped negative `sellable` when `T < 0`) without failing the suite. |
