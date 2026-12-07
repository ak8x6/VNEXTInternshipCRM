# M5 Solution-Aware Cloud Flows & Genuine Commercial Approval — Architecture, Evidence & Runbook

**Solution Name:** `VNEXTInternshipCRM`  
**Publisher:** `VNEXT Internship` (`VNEXTInternship`) | **Prefix:** `vn`  
**Milestone:** `M5 — Solution-Aware Cloud Flows (WF00–WF04) & Genuine Commercial Approval (EXT13) (W8–W9 | §8.6)`  
**Git Tag:** `m5-flows-approval`  
**Status:** **Completed & Verified Live (Including Genuine Human Manager Decisions)**

---

## 1. Executive Summary & Architectural Trust Boundary

Milestone 5 delivers the **commercial approval authority (`EXT13`)** and **four solution-aware Power Automate cloud flows (`WF00-Notify`, `WF01`, `WF02`, `WF04`)** while strictly preserving the M1–M3 **Single Server Trust Boundary** (`§6.2`, `§7.4`, `§8.6`):

1. **Server-Authoritative Approval Command (`EXT13` — `vn_ManageDealApproval`):** Synchronous Entity-bound Custom API on `vn_opportunity` supporting `Submit`, `RecordDecision`, and `Cancel`. Resolves the deal owner's native Dataverse Manager (`systemuser.parentsystemuserid`) on the server—never accepting a client-supplied approver—validates that the Manager is enabled, same-BU, distinct from the deal owner (`R-01`), and holds the `Sales Manager` role, and persists immutable `vn_approvalrequest` records exclusively through the `SR03` **Scoped Internal Writer** inside an atomic `EXT02` (`RowVersion` + `vn_commandsequence`) transaction.
2. **Unlocked Model-Driven Approval Dialog (`vn_dlg_approval.html` & `vn_crm_common.js`):** Replaces the M3 placeholder with live `EXT13` `Submit` and `Cancel` execution, reading dynamic `vn_ApprovalAmount` / `vn_ApprovalDiscount` thresholds, enforcing dirty-form save guards, surfacing all `R-01`/`R-02`/`[CRM021]` states clearly, and never claiming human approval upon `Submit`.
3. **Dedicated Least-Privilege `Automation Worker` & 3 Connection References:** All cloud-flow Dataverse triggers/reads/bound-action callbacks execute under a dedicated licensed `Automation Worker` identity assigned **only** custom role `VNEXT Automation Worker` (`44` least-privilege rights; **zero** Opportunity Write, Approval Request Create/Write, BPF Write, Delete, Share, or Admin rights), bound exclusively through solution Connection References (`vn_cr_dataverse_worker`, `vn_cr_approvals_worker`, `vn_cr_office365_notify`) and environment variable `vn_AutomationWorkerId`.
4. **Exactly Four Mandatory Solution-Aware Cloud Flows (`§8.6`, `§9`):**
   - **`WF00-Notify`:** Reusable child notification flow with HTML sanitization, `retryPolicy: none`, and structured `{ delivered, deliverystatus, errorsummary, notifyrunid }` response.
   - **`WF01 - Post-Qualification Follow-Up`:** Creates exactly one Normal-priority Task on the newly qualified Opportunity due `09:00 UTC` on the next UTC calendar day with Active-unique `vn_automationkey = postqual:{LeadGUID}`, recovering safely on replay without duplicates before calling `WF00-Notify`.
   - **`WF02 - Daily Reminders and Overdue Escalation`:** Runs daily at `09:00 UTC` using paged reads (`minimumItemCount: 5000`) and dynamic `vn_EscalationDays` (`7`), delivering one dated digest per owner via `WF00-Notify`, escalating `>= 7`-day overdue work to the owner's native Manager, and logging missing Managers visibly without dropping owner digests or mutating commercial/approval tables.
   - **`WF04 - Commercial Approval Coordination`:** Triggers on newly committed `Pending` `vn_approvalrequest` rows, reads the immutable server-resolved `vn_approver` snapshot, dispatches a real Power Automate **Approvals** request (`Basic`, `enableReassignment: false`, `retryPolicy: none`), carries the genuine Manager's Entra OID (`responder.id`), outcome, and comments back into **`EXT13 RecordDecision`** as `Automation Worker`, handles refused/stale callbacks and connector failures cleanly without ever direct-PATCHing `vn_approvalrequest` or auto-resubmitting on `Reject`, and notifies the deal owner via `WF00-Notify`.

```mermaid
flowchart TB
    subgraph UX["Model-Driven CRM (Signed-In Business User)"]
        DLG["vn_dlg_approval.html\nEXT13 Submit (Rep/Mgr/Admin)\nEXT13 Cancel (Sales Admin Only)"]
    end

    subgraph SERVER["Dataverse Single Server Trust Boundary (Synchronous C#)"]
        EXT13["Locked Bound Custom API EXT13\nvn_ManageDealApproval (vn_opportunity)\nSubmit · RecordDecision · Cancel"]
        GUARDS["PL02 SalesGuard & EXT02 Latch\nBlocks Raw Request Create/PATCH/Delete\nEnforces R-01, R-02, Sales Manager Role"]
        WRITER["SR03 Scoped Internal Writer\n(vn_InternalWriterUserId · 34 Rights)\nAtomic Request + Pointer Writes"]
        DB[("Dataverse Tables\nvn_opportunity · vn_approvalrequest\nvn_lead · task · phonecall")]
    end

    subgraph FLOWS["4 Solution-Aware Cloud Flows (Automation Worker · 44 Rights)"]
        WF01["WF01: Post-Qualification Follow-Up\nActive-Unique Key postqual:{LeadGUID}"]
        WF02["WF02: Daily 09:00 UTC Digest\nPaged Reads · >=7d Manager Escalation"]
        WF04["WF04: Commercial Approval Coordination\nReads vn_approver Snapshot Only\nretryPolicy=none · enableReassignment=false"]
        WF00["WF00-Notify (Child Flow)\nvn_cr_office365_notify · retryPolicy=none"]
    end

    subgraph HUMAN["Real Power Automate Approvals Service"]
        MGR["Genuine Human Sales Manager\nApprove / Reject (Entra OID Verified)"]
    end

    DLG -->|"Signed-In User + RowVersion"| EXT13
    EXT13 --> GUARDS
    GUARDS --> WRITER
    WRITER --> DB
    DB -->|"Qualified Lead"| WF01
    DB -->|"09:00 UTC Paged Read"| WF02
    DB -->|"Pending Request Added"| WF04
    WF04 -->|"vn_cr_approvals_worker"| MGR
    MGR -->|"Real Outcome + Entra OID + Comments"| WF04
    WF04 -->|"vn_cr_dataverse_worker\nRecordDecision (Never Direct PATCH)"| EXT13
    WF01 --> WF00
    WF02 --> WF00
    WF04 --> WF00
```

---

## 2. Identities, Least-Privilege Roles & Connection Reference Inventory

### 2.1 Technical Identities & Environment Variables

| Component | Schema / Role Name | Live GUID | Scope & Governance Proof |
| :--- | :--- | :--- | :--- |
| **`Automation Worker`** | Licensed Entra ID User bound to Dataverse `systemuser` | `5c5d6865-90f1-f111-a5ed-002248db522e` | Root BU, enabled, assigned **ONLY** `VNEXT Automation Worker`. Live verified: Reads PASS; direct `PATCH vn_opportunity` = `403`; direct `POST vn_approvalrequests` = `403`; `EXT13 Submit`/`Cancel` denied `[CRM013]`. |
| **Worker Security Role** | `VNEXT Automation Worker` | `66eff44e-90f1-f111-a5ed-002248db522e` | Packaged in `VNEXTInternshipCRM`. **`44` least-privilege rights**: Org Read on `vn_lead`, `vn_opportunity`, `vn_opportunityline`, `vn_approvalrequest`, `account`, `contact`, `systemuser`, `environmentvariabledefinition/value`, `activitypointer`, `task`, `phonecall`; Create/Append/AppendTo on `task` (for `WF01`) + webhook/callback registration. **Zero** Opportunity Write, Approval Request Create/Write, BPF Write, Delete, Share, or Admin privileges. |
| **Worker Env Var** | `vn_AutomationWorkerId` (`String`) | `2271a3a5-90f1-f111-a5ed-002248db522e` | Packaged in `VNEXTInternshipCRM` with blank default value; per-environment current value bound to `5c5d6865-90f1-f111-a5ed-002248db522e`. |
| **`SR03` Writer Role (Updated)** | `VNEXT Internal CRM Writer` | `14a71a69-2ce7-f111-84ea-002248db522e` | Updated `28 → 34` least-privilege rights (`prvReadRole` for server-side `Sales Manager` role verification + `5` read-only plugin-metadata rights). **Zero** write, delete, share, or admin expansion. |

### 2.2 Solution Connection References (`VNEXTInternshipCRM`)

| Connection Reference Logical Name | Record GUID | Connector API | Bound Connection Owner / Purpose |
| :--- | :--- | :--- | :--- |
| **`vn_cr_dataverse_worker`** | `2a71a3a5-90f1-f111-a5ed-002248db522e` | `shared_commondataserviceforapps` | `Automation Worker` — Dataverse triggers (`WF01`, `WF04`), paged reads (`WF02`), keyed Task Create (`WF01`), and bound `EXT13 RecordDecision` (`WF04`). |
| **`vn_cr_approvals_worker`** | `2d71a3a5-90f1-f111-a5ed-002248db522e` | `shared_approvals` | Standard Power Automate Approvals connector — `StartAndWaitForAnApproval` (`Basic`, `enableReassignment: false`, `retryPolicy: none`) in `WF04`. |
| **`vn_cr_office365_notify`** | `3171a3a5-90f1-f111-a5ed-002248db522e` | `shared_office365` | `Automation Worker` mailbox — internal email delivery exclusively inside child flow `WF00-Notify` (`retryPolicy: none`). |

---

## 3. `EXT13` (`vn_ManageDealApproval`), Guard Hardening & Approval Dialog

### 3.1 Locked Custom API Registration (`§7.0`, `§7.4`)

- **Custom API:** `vn_ManageDealApproval` (`d9ddbcb4-06f2-f111-a5ed-002248db522e`) → Plugin Type `VNEXT.CRM.Plugins.Apis.ManageDealApprovalApiPlugin` (`d8ddbcb4-06f2-f111-a5ed-002248db522e`, signed `VNEXT.CRM.Plugins.dll`).
- **Contract Metadata:** `BindingType = 1` (Entity), `BoundEntityLogicalName = vn_opportunity`, `IsFunction = false`, `IsPrivate = false`, `AllowedCustomProcessingStepType = 0` (None), `ExecutePrivilegeName = prvReadvn_opportunity` (allows `Automation Worker` with Read-only on Opportunity to invoke `RecordDecision` while C# enforces strict per-operation caller & Write/Admin checks!).
- **Locked Components:** **`12 / 12` `IsCustomizable = false`** (`1` Custom API + `6` Request Parameters + `5` Response Properties) inside `VNEXTInternshipCRM`.
  - **Inputs (`6`):** `Operation` (required `String`: `Submit` | `RecordDecision` | `Cancel`), `ExpectedRowVersion` (`String`), `RequestId` (`Guid`), `ResponderEntraId` (`String`), `Outcome` (`String`: `Approve` | `Reject`), `Comments` (`String`).
  - **Outputs (`5`):** `RequestId` (`Guid`), `Result` (`Integer`), `Accepted` (`Boolean`), `Reason` (`String`), `CorrelationId` (`String`).

### 3.2 Key Server Governance Rules Implemented & Unit-Tested (`108 / 108` xUnit Passing)
- **`Submit`:** Caller must be an enabled business user (never `Automation Worker`) with real Opportunity Write access (`RetrievePrincipalAccess`), Opportunity must be `Open` in `Propose` or `Close`, active lines must require approval (`Total >= vn_ApprovalAmount` OR `MaxDiscount > vn_ApprovalDiscount`), `ExpectedRowVersion` must match (`[CRM021]`), no current `Pending` or unchanged `Rejected` Request (`R-02` `[CRM012]`), and the deal owner's native `systemuser.parentsystemuserid` Manager must be enabled, same-BU, distinct from the deal owner (`R-01` `[CRM022]`), hold the `Sales Manager` role, and have Read access on the Opportunity. Atomically bumps `vn_commandsequence`, creates `vn_approvalrequest` (`Pending`), transfers ownership to `vn_dealowner`, and updates `vn_currentapproval`.
- **`RecordDecision`:** Caller must be the configured `vn_AutomationWorkerId` (`[CRM013]`), Request must match `vn_currentapproval` and remain `Pending`, immutable snapshots (`vn_dealowner`, `vn_approver`, `vn_total`, `vn_maxdiscount`) must still match live Opportunity/Lines, `ResponderEntraId` must resolve to an enabled same-BU `Sales Manager` matching `vn_approver` (and never `Automation Worker`), `Reject` requires non-blank `Comments`, and an `EXT02` parent latch precedes persisting `Approved`/`Rejected`, `vn_responder`, UTC `vn_respondedon`, and `vn_responsecomments` while keeping `vn_currentapproval` intact (`R-02`).
- **`Cancel`:** Caller must hold the **`Sales Administrator`** role (never `Automation Worker`, `Rep`, or `Manager`), target `RequestId` must match the current **`Pending`** Request (cancelling `Approved`, `Rejected`, `Superseded`, or `Cancelled` is denied `[CRM013]`), and fresh `ExpectedRowVersion` must match before atomically saving `Cancelled` (`100000005`) and clearing `vn_currentapproval`.
- **`ApprovalGovernanceService` & `SalesGuardPlugin` Hardening:** `Won` re-verifies that the responder holds the `Sales Manager` role; `SalesGuardPlugin` allows `EXT13`'s internal writer ONLY on valid `Pending → Approved/Rejected/Cancelled` transitions and `ownerid == vn_dealowner` handoff, blocking every raw `POST`/`PATCH`/`DELETE` on `vn_approvalrequest` even for `Automation Worker` and `Sales Administrator`.
- **Model-Driven Client (`src/webresources/vn_dlg_approval.html` & `vn_crm_common.js`):** Unlocked for live `EXT13 Submit` & `Cancel` with `guardDirtyForm()`, dynamic `vn_ApprovalAmount`/`vn_ApprovalDiscount` reads, clear display of all states (`Pending`, `Approved`, `Rejected` with `R-02` guidance, `Superseded`, `Cancelled`, `R-01` notice), and `[CRM021]` Refresh recovery.

---

## 4. Four Mandatory Solution-Aware Cloud Flows (`VNEXTInternshipCRM`)

All four cloud flows are packaged inside `VNEXTInternshipCRM`, active (`statecode = 1, statuscode = 2`), contain **zero hardcoded environment URLs or user credentials**, and rely exclusively on the three solution Connection References:

| Flow Name | Workflow ID (`workflowid`) | Trigger & Webhook Owner | Retry / Pagination Policy | Key Behavior & Guarantees |
| :--- | :--- | :--- | :--- | :--- |
| **`WF00-Notify`** | `96639ea2-0bf2-f111-a5ed-002248db522e` | Manual Child Trigger (`RecipientEmail`, `Subject`, `Category`, `MessageBody`, `RecordLink`, `CorrelationId`, `SourceFlow`, `RunReference`) | `SendEmailV2`: **`retryPolicy: none`** (no blind duplicate sends on uncertain transport) | Validates recipient & inputs, HTML-escapes body (`&`, `<`, `>`), sends via `vn_cr_office365_notify`, catches send errors, and returns typed `{ delivered, deliverystatus, errorsummary, notifyrunid }`. |
| **`WF01 - Post-Qualification Follow-Up`** | `b78b22ad-0bf2-f111-a5ed-002248db522e` | Dataverse `vn_lead` Modified (`statecode eq 1 and statuscode eq 100000002`), webhook `e1b3b2f9-0bf2-f111-a5ed-002248db522e` owned by **`Automation Worker`** | Safe reads: bounded retry; `Create_PostQual_Task`: relies on Active-unique `vn_automationkey`; `WF00`: `none` | Reads Opportunity & validated owner, creates 1 Normal Task due `09:00 UTC` next UTC day with `vn_automationkey = postqual:{LeadGUID}`. On replay/duplicate key conflict, `Scope_Recover_Existing_Keyed_Task` queries the existing keyed Task without failing or duplicating, then calls `WF00-Notify`. Mail failure never rolls back qualification or creates a second Task. |
| **`WF02 - Daily Reminders and Overdue Escalation`** | `a0f44128-0df2-f111-a5ed-002248db522e` | Recurrence Daily **`09:00 UTC`** | Paged reads (`minimumItemCount: 5000`) with exponential retry (`3`x `5s–30s`); `WF00` calls: **`retryPolicy: none`** | Reads `vn_EscalationDays` (`7`) dynamically, fetches due/overdue Open Leads and Open Tasks/Phone Calls grouped by owner, sends 1 dated owner digest (`digest:{yyyy-MM-dd}:{ownerId}`), escalates `>= 7d` overdue work to native Manager (`escalation:{yyyy-MM-dd}:{ownerId}:{managerId}`), logs missing/disabled Managers visibly in `Compose_WF02_Run_Summary` without dropping owner digests, and performs **zero** Opportunity or Approval Request writes. |
| **`WF04 - Commercial Approval Coordination`** | `7f0d7c6f-0ff2-f111-a5ed-002248db522e` | Dataverse `vn_approvalrequest` Added (`vn_result eq 100000000`), webhook `33803079-0ff2-f111-a5ed-002248db522e` owned by **`Automation Worker`** | Safe reads: exponential retry (`3`x `5s–30s`); `StartAndWaitForAnApproval`, `PerformBoundAction`, `WF00`: **`retryPolicy: none`** | Verifies Request is still `Pending`, loads Opportunity, Deal Owner, and immutable **`vn_approver`** (never selects/overrides approver), builds dynamic record deep link from Dataverse `@odata.id`, dispatches `Basic` Approval (`enableReassignment: false`), invokes bound **`EXT13 RecordDecision`** with `responder.id` (Entra OID), outcome, and comments, notifies Deal Owner via `WF00-Notify` (never auto-resubmits on `Reject`), catches refused/stale callbacks into `Scope_Handle_EXT13_Callback_Refusal`, and on connector failure leaves Request `Pending` (never direct-PATCHes). |

---

## 5. Live End-to-End Verification Evidence (`Ahmad's Vnext`)

All live tests were executed on `2026-12-07` against `Ahmad's Vnext` using isolated temporary `M5VERIFY-*` records (cleanly retired afterward) alongside `108/108` passing xUnit unit tests (`0` warnings, `0` errors).

### 5.1 Security, `EXT13` 12-Scenario Matrix & Flow Unit Proofs

| Verification Area | Scenarios Proven Live | Observed Outcome & Redacted Reference |
| :--- | :--- | :--- |
| **Worker RBAC (Step 0)** | Positive reads on Leads/Opps/Lines/Requests/EnvVars; direct `PATCH vn_opportunity`; direct `POST vn_approvalrequests` | Reads **200 OK**; raw `PATCH vn_opportunity` = **`403 Forbidden`**; raw `POST vn_approvalrequests` = **`403 Forbidden`**. |
| **`EXT13` 12-Scenario Multi-Persona Matrix (Step 2)** | `20/20` assertions across `Rep A1`, `Rep A2`, `Manager A`, `Rep B1`, `Sales Admin`, and `Automation Worker`: `CRM022` missing Manager, valid `Submit`, duplicate `CRM012`, stale `CRM021`, cross-BU denied, Worker `Submit`/`Cancel` denied, raw `PATCH vn_approvalrequests` denied (even for Worker & Sales Admin), non-Admin `Cancel` denied, non-Worker/wrong-BU/blank-Reject/random-GUID `RecordDecision` denied, Admin `Cancel` + late callback denied + fresh `Submit`, `EXT12` supersession + late callback denied, and `R-01` Manager-owned deal denied | **12/12 scenarios PASSED (20/20 assertions)**; all temp `M5VERIFY-EXT13-*` records retired cleanly. |
| **`WF00-Notify` & `WF01` Live + Replay (Step 4)** | Qualified `M5VERIFY-WF01` Lead via `EXT10` → `WF01` run + `WF00-Notify` child run; replayed identical `WF01` trigger to prove Active-unique key recovery | Initial run `08584049799649176104270206002CU00` **Succeeded** (3s): created 1 Normal Task `cc1b7215-...` owned by `Rep A1`, created by `Automation Worker`, due `2026-12-08T09:00:00Z`, `vn_automationkey = postqual:c11b7215-...`; `WF00` `08584049799634756902243846950CU26` **Sent**. Replay run `08584049799190596520983063844CU13` **Succeeded** via `Scope_Recover_Existing_Keyed_Task`; total Tasks remained **1**. |
| **`WF02` Baseline, Boundary & Zero-Mutation (Step 5)** | Baseline run on curated records + boundary run with due-today Lead, future-tomorrow Lead, 6-day overdue Task (`< 7d`), and exact 7-day overdue Lead (`2026-11-30`) with missing Manager | Baseline `08584049793369660818326867200CU09` **Succeeded**: 4/4 Owner Digests **Sent**, 3/3 Manager Escalations **Sent**, 1/1 Missing-Manager Warning logged visibly without dropping owner digest. Boundary `08584049791103019136289992301CU01` **Succeeded**: future Lead excluded, 6d Task not escalated, exact 7d Lead triggered warning, and `vn_opportunities` / `vn_approvalrequests` `max(modifiedon)` **100% unchanged**. |

### 5.2 Genuine Human Manager End-to-End Approval Matrix (Step 7)

All human approval clicks below were performed interactively by **`Manager A`** (`59c4affe-88e3-f111-84ea-002248db522e`, Entra OID `bfd5fb55-6e70-4228-9cd9-25e6e746222f`) inside Power Automate **Approvals → Received**:

| E2E Path | Action & Actor | Live Result & Saved State | Redacted Run / Request / Correlation Evidence |
| :--- | :--- | :--- | :--- |
| **Path A: Unapproved High-Value `Won` Blocked** | `Rep A1` invokes `EXT11 Won` on `$62,500` Deal A before approval | **Blocked** with `[CRM012]` | Deal A `4be2420a-...` (`Total = $62,500.00`) |
| **Path A: Genuine Manager Approve → High-Value `Won`** | `Rep A1` `EXT13 Submit` → `WF04` → **`Manager A` clicks Approve** (`"Approved Path A"`) → `WF04` `EXT13 RecordDecision` → `WF00-Notify` → `Rep A1` `EXT11 Won` | Request saved **`Approved`** (`100000001`), `vn_responder = Manager A`, `vn_respondedon = 2026-12-07T08:16:12Z`; Deal A closed **`Won`** (`statuscode = 100000001`, `vn_probability = 100`, `vn_closedamount = $62,500.00`) | Request `0f3922ff-...` · `WF04` `08584049765527024374431064606CU07` · `EXT13` corr `79e6d4ce-...` · `WF00` `08584049755120888156304740764CU23` (`Sent`) · `Won` corr `88839f3a-...` |
| **Path B: Genuine Manager Reject + `R-02` Enforcement** | `Rep A1` submits 15% discount Deal B → `WF04` → **`Manager A` clicks Reject** (`"Discount exceeds policy"`) → tested unchanged `Submit`, Admin `Cancel` on `Rejected`, and `Won` | Request 1 saved **`Rejected`** (`100000002`, `2026-12-07T08:15:41Z`), pointer retained, no auto-resubmit; unchanged `Submit` denied **`[CRM012]`**, Admin `Cancel` denied **`[CRM013]`**, `Won` denied **`[CRM012]`** | Request 1 `129a6076-...` · `WF04` `08584049762959121993818577332CU00` · `EXT13` corr `5b6caedf-...` · `WF00` `08584049755432875427034051289CU11` (`Sent`) |
| **Path B: Real `EXT12` Line Change → Fresh Submit → Genuine Re-Approval** | `Rep A1` runs `EXT12` Add (12% line) + Remove (old 15% line) → fresh `EXT13 Submit` → **`Manager A` clicks Approve** | `EXT12` Add cleared `vn_currentapproval` while Request 1 remained immutable `Rejected`; Request 2 created with new GUID and saved **`Approved`** (`2026-12-07T08:22:58Z`) | Request 2 `d0aa864c-...` · Submit corr `3534cb03-...` · `WF04` `08584049752437498490807247569CU12` · `EXT13` corr `035ff935-...` · `WF00` `08584049751066519345387683573CU19` (`Sent`) |
| **Path B: Approved Request Line-Change Supersession** | `Rep A1` runs `EXT12` Add (`1 × PRD-1001`) on already-Approved Deal B → attempts `EXT11 Won` | Request 2 atomically transitioned to **`Superseded`** (`100000003`), `vn_currentapproval` cleared, and **`Won` blocked again with `[CRM012]`** | Supersession `EXT12` corr `d0cd635b-...` |
| **Path C: Concurrent `Submit` Race** | Two simultaneous parallel `EXT13 Submit` calls by `Rep A1` on `$50,000` Deal C with same `RowVersion` | Exact serialization: **1 succeeded** (`Pending` Request created), **1 rejected with `[CRM021]`**; total Pending Requests = **1** | Request `68341886-...` · Submit corr `b44635e3-...` · Conflict corr `873af8bf-...` |
| **Path C: Admin `Cancel` & Live Stale/Late Callback Refusal** | `Sales Administrator` cancels Deal C's Pending Request while `WF04` card is open → **`Manager A` clicks Approve on stale card** | `EXT13` refused late callback with **`[CRM013]`**; `WF04` `Scope_Handle_EXT13_Callback_Refusal` succeeded (`CallbackRefusedByEXT13`) and emailed owner; Request stayed **`Cancelled`** (`100000005`) and pointer stayed `null` | Cancel corr `c8d15333-...` · `WF04` `08584049762713516729436426884CU00` · Refusal corr `710ee99a-...` · `WF00` `08584049755974130149314237852CU03` (`Sent`) |

---

## 6. Operational Failure & Recovery Runbook (`§8.6`)

> **Golden Rule:** Flow run history is **diagnostic evidence only** — never business approval authority. An Administrator must **never** manually mark a `vn_approvalrequest` row `Approved`, disable `PL02`, or bypass `EXT13`.

| Failure Scenario | Observable Symptoms | Safe Diagnosis Steps | Authorized Recovery Procedure |
| :--- | :--- | :--- | :--- |
| **1. `WF04` Approvals Connector Failure / Timeout / Uncertain Send** | `WF04` run enters `Scope_Handle_Approval_Connector_Failure` (`ConnectorFailedOrTimedOut_LeftPending`); owner receives *Approval Delivery Alert* email; Opportunity remains `Pending` and high-value `Won` stays blocked (`[CRM012]`). | 1. Open `WF04` run history in Power Automate (`Ahmad's Vnext`) using the Run ID from the email or `vn_approvalrequestid`.<br>2. Inspect `Start_And_Wait_For_Approval` error details and check Power Automate Approvals (`Sent`) to see if an approval card was actually created.<br>3. Verify `vn_cr_approvals_worker` connection status is `Connected`. | 1. Restore/re-authenticate `vn_cr_approvals_worker` if expired.<br>2. **Do NOT retry the failed `WF04` run blindly** (risks duplicate cards).<br>3. If the Manager never received a usable card, have a **`Sales Administrator`** open the Opportunity → **Deal Approval** → **Cancel Pending Request** (`EXT13 Cancel`, leaving Request `Cancelled` and clearing pointer).<br>4. Have the Deal Owner submit a **fresh** `EXT13 Submit` (new GUID & clean `WF04` run). |
| **2. `WF04` Late / Stale / Unauthorized Callback Refused (`[CRM013]`)** | `WF04` enters `Scope_Handle_EXT13_Callback_Refusal` (`CallbackRefusedByEXT13`); owner receives *Approval Response Not Applied* email; Dataverse Request stays `Superseded`, `Cancelled`, `Pending` (if blank Reject comment), or unchanged. | 1. Inspect `Compose_WF04_Callback_Refused_Summary.ext13Error` for the exact `[CRM013]` message and `CorrelationId`.<br>2. Compare `vn_approvalrequest.vn_result` and `vn_opportunity.vn_currentapproval`. | - **If Superseded or Cancelled:** Expected behavior — Dataverse truth wins; no action needed unless a fresh `Submit` is desired.<br>- **If Manager clicked Reject with blank comments:** Request remains `Pending`; Admin may `Cancel` and Rep re-submits so the Manager provides required comments.<br>- **If Manager was disabled or moved BU mid-flight:** Admin fixes `systemuser` / `parentsystemuserid`, cancels the Pending Request via `EXT13 Cancel`, and Rep submits fresh. |
| **3. `WF00-Notify` Failed or Uncertain Mail Delivery** | Calling flow (`WF01`/`WF02`/`WF04`) records `delivered: false` or `NotifyFailed` in its run summary; business records (`vn_opportunity`, `vn_approvalrequest`, `task`) remain intact and uncorrupted. | 1. Inspect the `notifyrunid` in `WF00-Notify` run history (`Send_Internal_Email`).<br>2. Verify `vn_cr_office365_notify` connection status and recipient's `internalemailaddress`. | - **If clearly failed before send (e.g., expired connection / invalid recipient):** Fix the connection or recipient email. Because `WF00-Notify` uses `retryPolicy: none` and has no delivery ledger, **do NOT blindly resubmit** if the error was a network timeout after send.<br>- **For `WF04`:** Remind the owner to view authoritative approval status directly in CRM (`Deal Approval` dialog); email failure never blocks `Won` once `EXT13` saved `Approved`. |
| **4. `WF01` Interrupted or Replayed After Lead Qualification** | Qualified Lead committed cleanly, but `WF01` failed mid-run or triggered twice. | 1. Query Dataverse `tasks` where `vn_automationkey = postqual:{LeadGUID}`.<br>2. Inspect `WF01` run history (`Create_PostQual_Task` and `Scope_Recover_Existing_Keyed_Task`). | - **If Task already exists:** Safe to leave as-is (or resubmit `WF01` — `Scope_Recover_Existing_Keyed_Task` detects the Active-unique key, avoids duplicates, and sends the summary email).<br>- **If no Task exists:** Fix underlying connection/owner issue and **Resubmit** the failed `WF01` run; Active-unique `vn_automationkey` guarantees at most one Active follow-up Task. |
| **5. `WF02` Missing or Disabled Native Manager (`parentsystemuserid`)** | `WF02` completes `Succeeded`, delivers the owner's own daily digest, and logs an entry in `Compose_WF02_Run_Summary.missingManagerWarnings`. | 1. Open the daily `09:00 UTC` `WF02` run → inspect `Compose_WF02_Run_Summary.missingManagerWarnings`.<br>2. Check the listed user's `Manager` (`parentsystemuserid`) in Power Platform Admin Center / Dataverse `systemuser`. | - For sales reps who require escalation & approval routing, configure an enabled same-BU `Sales Manager` on `systemuser.parentsystemuserid`.<br>- For top-level Managers/Admins intentionally without a Manager, no action is required (their own daily digest is still delivered). |
| **6. `EXT13` Missing Worker / Writer Environment Variable After Target Import** | `EXT13` throws `[CRM008]` or `[CRM013]` after importing `VNEXTInternshipCRM` into a new environment (e.g., M8 clean target). | Verify environment variable current values for `vn_InternalWriterUserId` and `vn_AutomationWorkerId`, plus all 3 Connection References (`vn_cr_dataverse_worker`, `vn_cr_approvals_worker`, `vn_cr_office365_notify`). | Set both environment variable current values to the target environment's `systemuserid`s, bind all 3 Connection References, turn on `WF00-Notify` first and then `WF01`, `WF02`, `WF04`, and verify `callbackregistration` owners match the target `Automation Worker`. |
