# M4 Read-Only PCF & Hosted Two-Screen Code App — Architecture, Contracts & Verification

**Solution Name:** `VNEXTInternshipCRM`  
**Publisher:** `VNEXT Internship` (`VNEXTInternship`) | **Prefix:** `vn`  
**Milestone:** `M4 — Read-Only PCF Control (PCF01) & Hosted Two-Screen Code App (CA01/CA02) (W7 | §8.5)`  
**Git Tag:** `m4-pcf-codeapp`  
**Status:** **Completed & Verified**

---

## 1. Executive Summary & Architectural Boundaries

Milestone 4 adds two modern pro-developer TypeScript/React user interfaces on top of the M1–M3 **Single Server Trust Boundary** (`§8.5`):

1. **`PCF01` (`vn_VNEXT.DealHealthPanel` v`1.0.1`):** A strictly **read-only** virtual React PCF control mounted on the **Opportunity Main Form (`Summary` tab, `UX05`)** that evaluates deterministic **`BR30`** Deal Health (`Healthy`, `At Risk` with all applicable reasons and source values, `Closed`, or `Data unavailable`) purely from its 6 bound form inputs—with zero business outputs (`getOutputs() => {}`), zero independent Dataverse fetches, zero external CDN dependencies, and a single `60 s` UTC clock timer released cleanly on `destroy()`.
2. **`CA01` / `CA02` (`VNEXT Sales Rep Workbench`, `vn_vnextsalesrepworkbench_c60d2`):** A **solution-aware hosted two-screen Power Apps Code App** packaged inside `VNEXTInternshipCRM` (`ComponentType = 300`, `almMode = Solution`) providing:
   - **Screen 1 — `Today (CA01)`:** Server-filtered, selected-column, 50-row server-paged (`skipToken` / `Load More`) daily queues for the signed-in user's permitted Due Open Leads (`V02`), unfinished due/overdue native Tasks & Phone Calls (`V10`/`V11` rendered in the **user's local timezone**), and At-Risk / Closing Open Opportunities (`V08` + `BR30` parity with `PCF01`), plus narrow authorized Lead follow-up editing (`vn_nextstep` & `vn_nextfollowupdate` only) and dynamic Model-Driven deep links.
   - **Screen 2 — `Qualify (CA02)`:** Read-only **`BR03`** Lead readiness assessment highlighting every missing field, opaque `RowVersion` extraction (`@odata.etag` with `versionnumber` fallback), all 3 explicit customer selection paths (`Reuse+Reuse`, `Reuse+Create`, `Create+Create` with creation confirmations and Contact-without-Account prevented), and single-authority server qualification exclusively through the generated bound Custom API **`EXT10` (`vn_QualifyLead`)** service—with **zero direct browser conversion CRUD** and **zero Maker/Admin/Worker fallback**.

```mermaid
flowchart TB
    subgraph MDA["Model-Driven App (vn_VNEXTSalesCRM)"]
        OPP["Opportunity Main Form (UX05)\nSummary Tab -> Deal_Health_Section"]
        PCF["PCF01: vn_VNEXT.DealHealthPanel (v1.0.1)\nRead-Only Virtual React Control\n6 Bound Inputs · getOutputs()={} · 60s UTC Clock"]
    end

    subgraph CODEAPP["Hosted Code App (VNEXT Sales Rep Workbench · Solution-Aware)"]
        GUARD["SR03/SR04 Effective Principal Guard\ngetContext() + systemuser EqualUserId\nEnabled · BU · Entra OID Cross-Check (Zero Fallback)"]
        CA01["Screen 1: Today (CA01)\n- My Leads Due (UTC, <=50/page, Narrow Edit)\n- My Activities (Local Time, Task/PhoneCall)\n- At-Risk/Closing Deals (BR30, My/Permitted)"]
        CA02["Screen 2: Qualify (CA02)\n- Read-Only BR03 Assessment & RowVersion\n- 3 Explicit Customer Paths (Confirmation Gates)\n- Generated EXT10 Service (Zero Direct Creates)"]
    end

    subgraph SERVER["Dataverse Single Server Trust Boundary (M1–M3)"]
        TBL["9 Generated Dataverse Table Services\nsystemuser · vn_lead · vn_opportunity · account\ncontact · activitypointer · task · phonecall · appmodule"]
        EXT10["Bound Custom API EXT10: vn_QualifyLead\nPOST /api/data/v9.2/vn_leads({id})/Microsoft.Dynamics.CRM.vn_QualifyLead"]
        PL["PL01–PL03 Synchronous C# Guards (80 Steps)\nRowVersion · RBAC · BU Isolation · Audit Immutability"]
    end

    OPP -.->|"6 Bound Form Parameters (Read-Only)"| PCF
    GUARD --> CA01
    GUARD --> CA02
    CA01 -->|"Signed-In User (OData <=50/page & Narrow PATCH)"| TBL
    CA02 -->|"Signed-In User (Read Lookups <=50/page)"| TBL
    CA02 -->|"Signed-In User (action: 'customapi')"| EXT10
    TBL --> PL
    EXT10 --> PL
    CA01 -.->|"Dynamic Model-Driven Deep Links"| MDA
    CA02 -.->|"Result Record Deep Links"| MDA
```

---

## 2. `PCF01` — `DealHealthPanel` (`src/pcf/DealHealthPanel/`)

### 2.1 Manifest, Platform Libraries & Packaging Metadata

| Property | Verified Live & Solution Value |
| :--- | :--- |
| **Control Schema Name** | `vn_VNEXT.DealHealthPanel` (`customcontrolid = 272afa58-6b41-41bd-8994-33013b77c4e9`) |
| **Namespace / Constructor / Version** | `VNEXT` · `DealHealthPanel` · **`1.0.1`** |
| **Control Type / External Services** | `virtual` (ReactControl) · `<external-service-usage enabled="false" />` |
| **Platform Libraries** | `React 16.14.0` (scoped local CSS `css/DealHealthPanel.css`, zero unsupported Fluent platform version pins, zero external CDN URLs) |
| **Production Bundle Size** | `15.8 KiB` minified (`bundle.js`, `0` CDN references, `0` `webAPI` / `fetch` calls) |
| **Solution Packaging** | `VNEXTInternshipCRM` (`ComponentType = 66`), unpacked under `solutions/VNEXTInternshipCRM/Controls/vn_VNEXT.DealHealthPanel/` |
| **Form Placement (`UX05`)** | Opportunity Main Form `{724a983e-672d-45be-9ce5-14552aa74196}` → `Summary` tab → `Deal_Health_Section` (`uniqueid = {724a983e-672d-45be-9ce5-14552aa70017}`), bound on `formFactor` `0` (Web), `1` (Phone), and `2` (Tablet) |

### 2.2 Exact 6 Bound Manifest Properties (`§8.5`)

| Manifest Property | Dataverse Bound Field | Manifest Type | Purpose |
| :--- | :--- | :--- | :--- |
| `lastProgressOn` *(required)* | `vn_lastprogresson` | `DateAndTime.DateAndTime` | `BR30` stale-progress threshold (`> 14` UTC days, `TimeZoneIndependent` UTC instant preserved directly via `raw.getTime()`) |
| `expectedCloseDate` | `vn_expectedclosedate` | `DateAndTime.DateOnly` | `BR30` overdue close check (`< UTC Today`, timezone-safe `DateOnly` extraction) |
| `nextFollowupDate` | `vn_nextfollowupdate` | `DateAndTime.DateOnly` | `BR30` overdue follow-up check (`< UTC Today`, timezone-safe `DateOnly` extraction) |
| `stage` | `vn_stage` | `OptionSet` | Context display (`Qualify`, `Develop`, `Propose`, `Close`) |
| `stateCode` | `statecode` | `OptionSet` | `0` (Open) evaluates `BR30`; `1` (Inactive/Closed) renders `Closed` with zero active risk flags |
| `nextStep` | `vn_nextstep` | `SingleLine.Text` | Read-only contextual next action display |

### 2.3 Deterministic `BR30` Engine, Read-Only & Accessibility Guarantees
- **Zero Business Outputs:** `init()` intentionally ignores `notifyOutputChanged`, and `getOutputs()` unconditionally returns `{}`—never mutating or dirtying the Opportunity form.
- **UTC Refresh Timer & Teardown (`logic/utcClockController.ts`):** Runs at most once per minute (`60,000 ms`) so deals flip cleanly across UTC midnight or the 14-day threshold while open, and clears its interval/listeners in `destroy()`.
- **Strict Null Safety:** Missing required risk inputs on an Open Opportunity render **`Data unavailable`** (never falsely `Healthy`), while still surfacing any risk signals detected on available dates.
- **Accessibility:** Semantic landmarks (`role="region"`), status badge with non-color icon + text label, keyboard-operable **`Show BR30 rules`** disclosure (`aria-expanded`, `aria-controls`, visible `:focus-visible` ring), and WCAG AA color contrast.
- **Live Browser Timezone Parity Fix (`v1.0.0 → v1.0.1`):** Live UTC+2 browser verification confirmed Dataverse UCI delivers `TimeZoneIndependent` `vn_lastprogresson` as a JS `Date` whose UTC epoch already matches the stored UTC instant; `v1.0.1` reads `raw.getTime()` directly and was visually verified to match Dataverse verbatim (`2026-11-24 13:58 UTC (5 days ago)` matching `11/24/2026 1:58 PM`).

---

## 3. `CA01` / `CA02` — Hosted Sales Rep Workbench Code App (`src/codeapp/SalesRepWorkbench/`)

### 3.1 Hosting, Solution Packaging & Least-Privilege Entitlements

| Property | Verified Live Value |
| :--- | :--- |
| **App Display Name / Schema Name** | `VNEXT Sales Rep Workbench` · `vn_vnextsalesrepworkbench_c60d2` |
| **Published App ID** | `0ba0e756-7214-4870-a96f-322b2229c2c7` (`power.config.json`) |
| **ALM / Solution Status** | **`almMode = Solution`** · Registered inside **`VNEXTInternshipCRM` → Apps** (`ComponentType = 300`), unpacked into `solutions/VNEXTInternshipCRM/` |
| **Toolchain & Runtime SDK** | React `19.1.0` · TypeScript `5.8.3` · Vite `6.3.5` · `@microsoft/power-apps@1.6.0` · `@microsoft/power-apps-vite@1.0.13` |
| **External CDNs / Stored Secrets** | **`0`** external CDN references · **`0`** hardcoded org URLs, emails, passwords, or tokens |
| **App Sharing & Entitlements (`SR01`)** | `Owner`: Platform Admin; **`CanView` (standard User — NOT Co-owner)**: `Sales Administrator`, `Manager A`, `Rep A1`, `Rep A2`, `Manager B`, `Rep B1` (each user runs under their own live Entra/Dataverse identity with their assigned BU security role) |

*(Environment-specific hosted Play URL and local test user UPNs are maintained strictly in gitignored `readme_local.md`.)*

### 3.2 Generated Dataverse Services & Bound `EXT10` Custom API Metadata
- **9 Generated Dataverse Table Services (`pac code add-data-source -a dataverse -t <table>`):**
  - `SystemusersService` (`systemuser`), `Vn_leadsService` (`vn_lead`), `Vn_opportunitiesService` (`vn_opportunity`), `AccountsService` (`account`), `ContactsService` (`contact`), `ActivitypointersService` (`activitypointer`), `TasksService` (`task`), `PhonecallsService` (`phonecall`), `AppmodulesService` (`appmodule`).
- **Generated Bound-Action Metadata for `EXT10` (`vn_QualifyLead`):**
  - Schema: `.power/schemas/dataverse/vn_QualifyLead.Schema.json` (`Microsoft.PowerApps/dataverseOperation`)
  - Runtime manifest: `.power/schemas/appschemas/dataSourcesInfo.ts` (`POST /api/data/v9.2/vn_leads({id})/Microsoft.Dynamics.CRM.vn_QualifyLead`, exact 6 parameters verified 1:1 against live Dataverse CSDL `$metadata` and unpacked `solutions/VNEXTInternshipCRM/customapis/vn_QualifyLead/`).
  - Typed Model & Service: `src/generated/models/Vn_QualifyLeadModel.ts` & `src/generated/services/Vn_QualifyLeadService.ts` executing via `getClient(dataSourcesInfo).executeAsync({ dataverseRequest: { action: 'customapi', ... } })`.

### 3.3 `SR03/SR04` Effective Principal Guard (`src/auth/identityGuard.ts`, `principalEvaluation.ts`)
- Calls `getContext()` from `@microsoft/power-apps/app` and verifies the effective Dataverse principal using the fixed `eq-userid` query on native `systemuser`:
  - `filter: "Microsoft.Dynamics.CRM.EqualUserId(PropertyName='systemuserid')"` (`select` limited to 6 identity/BU fields; avoids `systemuserroles_association` expand which least-privilege Reps lack `prvReadRole` to query).
- Denies access cleanly (with **zero Maker/Worker/Admin fallback**) if the host session is missing, the query returns `!= 1` row, `isdisabled === true`, `_businessunitid_value` is invalid, or Entra `objectId` / `systemUserId` mismatches the Dataverse caller.
- Dynamically resolves `dataverseOrgUrl` (`getContext().app.dataverseOrgUrl`) and `vn_VNEXTSalesCRM` `appmoduleid` (`AppmodulesService.getAll`) for clean Model-Driven deep links (`buildModelDrivenRecordUrl`).

### 3.4 Screen 1 (`CA01` — `Today`) & Screen 2 (`CA02` — `Qualify`) Guarantees
- **Server-Filtered, Selected-Column, <= 50-Row Paged Queries (`src/domain/todayQueries.ts`, `qualifyLogic.ts`):**
  - Every table query uses explicit `$select`, server `$filter`, due-date/priority `$orderby`, `maxPageSize: 50`, pinned snapshot timestamp + `$skiptoken` **`Load More`**, and **zero** speculative `$count`.
  - Monotonic request-sequence guards prevent race conditions on rapid scope switches (`My Deals` / `All Permitted Deals`) or Account searches.
- **Timezone Fidelity (`§1.1`):**
  - Business dates (`vn_nextfollowupdate`, `vn_expectedclosedate`, `vn_lastprogresson`) evaluate and render in **UTC** (`YYYY-MM-DD` / `YYYY-MM-DD HH:mm UTC`).
  - Native `UserLocal` Tasks & Phone Calls (`activitypointer.scheduledend`) render in the signed-in user's **local timezone** with an explicit timezone abbreviation (`formatLocalActivityDateTime`).
- **Narrow Lead Quick Edit (`CA01`):**
  - Inline editor allows mutating **only** `vn_nextstep` and `vn_nextfollowupdate` (matching `PL01` nonblank `vn_nextstep` rule on `Contacted` Leads), never exposing status, owner, budget, or conversion writes.
- **Single-Authority `EXT10` Qualification (`CA02`):**
  - Displays read-only `BR03` readiness checklist highlighting every missing field (`Active & Contacted`, `Company Name`, `Last Name`, `Email or Phone` + format, `Business Need`, `Next Step`, `Next Follow-up Date`, optional `Budget`).
  - Enforces all **3 explicit customer paths** with mandatory confirmation checkboxes for Path 2 (new Contact) and Path 3 (new Account + Contact); Contact-without-Account is structurally impossible.
  - Prevents double-submit via synchronous `submitLockRef` + disabled state, retains all user inputs on validation error or `[CRM021]` conflict (offering one-click **`Refresh Lead & Version`**), handles safe idempotent readback (`WasAlreadyQualified = true`), and displays resulting `AccountId`, `ContactId`, `OpportunityId`, `WasAlreadyQualified`, `CorrelationId`, and Model-Driven **`Open in CRM`** deep links.
  - **Accessible Distinct States:** Explicit `Loading` (`role="status"`), `Empty` (`"No authorized matching records."`), `Access Denied` (`role="alert"`), `Validation Error`, `Concurrency Conflict`, and `Temporary Failure` (with `Retry` + `CorrelationId`) banners across every screen and queue.

---

## 4. Comprehensive M4 Verification & Audit Evidence Matrix

| Verification Suite | Scope & Personas Exercised | Observed Result | Status |
| :--- | :--- | :--- | :---: |
| **`PCF01` Unit Tests & ESLint** | `src/pcf/DealHealthPanel/tests/dealHealth.test.ts` (`BR30` rules, boundaries, UTC midnight tick, `destroy()` cleanup, UCI UTC extraction) + `pcf-scripts lint` | **`22 / 22` Passed** · **`0` Lint Errors** · `15.8 KiB` prod bundle (`0` CDNs, `0` `webAPI`) | **PASS** |
| **`PCF01` Live Browser & Multi-Persona Check** | Opportunity Summary (`UX05`) across `Healthy`, exact `UTC Today`, `At Risk` (1- and 2-reason), `Closed`, keyboard `Show BR30 rules`, zero dirty form, exact UTC timestamp (`13:58 UTC` match), plus `Rep A1`/`Manager A`/`Rep B1` RBAC | **`100%` Visually Verified Live** & cross-BU `Rep B1` denied `Sales A` Opportunity | **PASS** |
| **Code App Automated Tests, Typecheck & Build** | `tests/step4Foundation.test.ts`, `step5Today.test.ts`, `step6Qualify.test.ts` (principal guard, `EXT10` metadata, `BR30` parity, `BR03` readiness, 3 paths, narrow Lead patch, static guard forbidding direct creates & raw `fetch()`) | **`42 / 42` Passed** (`11` suites) · **`0` TS Errors** · clean Vite prod build | **PASS** |
| **SDK `DataverseDataOperationExecutor` Runtime Test** | Real `@microsoft/power-apps@1.6.0` executor invoked with generated `dataSourcesInfo.ts` across `EXT10` Paths 1, 2, and 3 | Resolved exact `POST /api/data/v9.2/vn_leads({id})/Microsoft.Dynamics.CRM.vn_QualifyLead` & exact body keys | **PASS** |
| **Live 7-User OData & BU Isolation Matrix** | `Admin`, `Sales Administrator`, `Manager A`, `Rep A1`, `Rep A2`, `Manager B`, `Rep B1` across all 6 table queries + `skipToken` paging (`maxPageSize=2`) | **`7 / 7` Users `HTTP 200 OK`** · `Rep A1` (`Sales A` only), `Rep B1` (`Sales B` only), `Manager A` (`Rep A1` + `Rep A2` only), distinct paged cursors | **PASS** |
| **Live 15-Check Server E2E Suite (`M4VERIFY-*`)** | Under real `Rep A1` & `Rep B1`: narrow Lead PATCH + `RowVersion` advance, `[CRM001]`, cross-BU `403`, `[CRM002]` missing Company & past close date, `[CRM021]` stale RowVersion, `[CRM013]` cross-BU `EXT10`, `[CRM003]`/`[CRM004]` Contact-only, positive **Paths 1, 2, and 3**, cross-BU Opp read `403`, safe replay `WasAlreadyQualified = true`; all temp records retired cleanly via M3 transitions (`0` active temp records, `0` curated demo records modified) | **`15 / 15` Assertions Passed** | **PASS** |
| **Live Hosted Power Apps Player Verification (`Rep A1` & `Rep B1`)** | Two separate InPrivate browser sessions on hosted `VNEXT Sales Rep Workbench` (`0ba0e756-...`) | Both sessions authenticated via `SR03/SR04` (`Rep A1 · BU: Sales A`, `Rep B1 · BU: Sales B`), rendered UTC dates vs local-time Activities, enforced BU isolation & empty state (`No authorized matching records.`), and loaded `CA02` cleanly | **PASS** |

---

## 5. Deliverable Inventory

```text
VNEXTInternshipCRM/
├── docs/
│   ├── M4_PCF_and_Code_App.md                      <-- (This Document)
│   └── DATA_INVENTORY.md                           <-- Synchronized with M4 verification archive note
├── solutions/
│   └── VNEXTInternshipCRM/                         <-- Unpacked Dataverse Solution (M0–M4 Synced)
│       ├── CanvasApps/                             <-- Solution-aware VNEXT Sales Rep Workbench Code App
│       ├── Controls/vn_VNEXT.DealHealthPanel/      <-- PCF01 v1.0.1 manifest, bundle.js, CSS, strings
│       ├── Entities/vn_opportunity/FormXml/main/   <-- UX05 Opportunity Main Form with PCF01 6-param binding
│       └── Other/Solution.xml                      <-- RootComponent type="66" (PCF01) & type="300" (Code App)
└── src/
    ├── pcf/DealHealthPanel/                        <-- PCF01 TypeScript/React source, CSS, resx, 22 unit tests
    └── codeapp/SalesRepWorkbench/                  <-- CA01/CA02 React/Vite Code App, 9 table + EXT10 services, 42 unit tests
```
