# SAP Blocked Payment Resolution Agent (CAP + LangGraph + SAPUI5)

An enterprise-style **Agentic AI** application built on **SAP Cloud Application Programming Model (CAP)**, **LangGraph.js**, and **SAPUI5 (`sap.f.DynamicPage`)** to investigate and resolve **Blocked Supplier Payments** in SAP Procure-to-Pay (MM-IV / FI-AP).

---

## Business Problem

In SAP S/4HANA, a supplier invoice (**IR**) is automatically **blocked for payment** when verification fails or a risk flag exists:
- **Price Variance (`PO` vs. `IR`)**: Billed unit price or total exceeds company tolerance.
- **Quantity Variance (`GR` vs. `IR`)**: Supplier billed for more units than physically received at the warehouse (including partial deliveries).
- **Supplier Master & Fraud Risk**: Vendor is blocked, has an invalid Tax ID, or recently changed bank account details within the fraud cooldown window.
- **Quality Hold**: Goods Receipt (`GR`) failed or is still in quality inspection.

### How This Agent Solves It (Smart Gatekeeper + HITL)
1. **Deterministic Verification First (Zero LLM Math)**: Computes exact line-by-line **3-Way Match (PO vs. GR vs. IR)** variances, supplier risk checks, and GR quality checks against per-company `ToleranceConfigs`.
2. **AI Payment Risk Assessment**: Generates a structured risk rating (`LOW` / `MEDIUM` / `HIGH`), recommendation (`APPROVE` / `REJECT`), and plain-English explanation.
3. **Policy-Driven Routing**:
   - **Real / Critical Difference** → Automatically kept **blocked / `REJECTED`** (`decidedBy = 'AI_AGENT'`). The user does **not** need to manually reject bad invoices.
   - **Minor / Within-Tolerance Difference** → Pauses at a **Human-in-the-Loop (HITL) `interrupt()`** (`PENDING_APPROVAL`) so an authorized `APApprover` can review the exact differences and click the secured **Approve & Release Payment** action.

---

## LangGraph Workflow

```text
START
  │
  ▼
[1. fetchContextNode]       Load Blocked IR + Supplier (+Bank) + PO + GRs + Tolerance (CompanyCode-scoped)
  │
  ▼
[2. verifyMatchNode]        Deterministic 3-Way Match (PO vs GR vs IR) + Supplier/Bank Fraud + GR Quality
  │
  ▼
[3. aiAnalyzeNode]          LLM Payment Risk Assessment -> Risk, Recommendation & Plain-English Summary
  │
  ▼
◆ Conditional Router ─── isRealDifference || recommendation === 'REJECT' ?
  │
  ├── YES (Real difference) ───────────────────────────┐
  │   (Auto-rejected; user does not need to reject)    │
  │                                                    ▼
  └── NO (Minor / reviewable diff)          [5. finalizeDecisionNode]
          │                                  • Auto-rejected -> status = REJECTED (stays blocked)
          ▼                                  • Human approved -> status = RELEASED (block removed)
    [4. humanApprovalNode]                   • Writes full audit row to AgentInvestigations
     ⏸️ interrupt() pauses graph                       │
     • Surfaces PO/GR/IR diff & summary                ▼
     • Resumes via secured Approve action             END
          │
          └────────────────────────────────────────────┘
```

---

## Current Data Architecture & Future SAP S/4HANA Integration

> **Note on SAP S/4HANA Connectivity:**
> Because no live SAP S/4HANA system is connected at this stage, all SAP P2P master and transactional entities (`Suppliers`, `SupplierBankDetails`, `PurchaseOrders`, `GoodsReceipts`, `SupplierInvoices`) are currently modeled and persisted locally in **SAP CAP + SQLite** with realistic CSV seed data under `db/data/`.
>
> **Moving to Live SAP S/4HANA Later:**
> When an SAP S/4HANA system is available, those replicated entities can be **virtualized** using CAP's **`@cds.persistence.skip`** annotation (removing local DB tables) and delegated to live S/4HANA OData APIs (such as `API_SUPPLIERINVOICE_PROCESS_SRV`, `API_PURCHASEORDER_PROCESS_SRV`, `API_MATERIAL_DOCUMENT_SRV`, and `API_BUSINESS_PARTNER`) via `cds.connect.to(...)` — while keeping `ToleranceConfigs`, `AgentInvestigations`, and the entire LangGraph agent workflow unchanged.

---

## Security (`xssec` / XSUAA Company Code Isolation)

Authorization is modularized in [`srv/BlockedPaymentAuth.cds`](srv/BlockedPaymentAuth.cds) and [`xs-security.json`](xs-security.json):
- **Row-Level Security**: All entities enforce `@restrict` with `where: 'companyCode = $user.CompanyCode'`.
- **Role Enforcement**:
  - `APClerk`: Read entities & run `analyzeBlockedInvoice` for assigned Company Code(s).
  - `APApprover`: Full access + authorized to invoke the secured `approveBlockedInvoice` action for assigned Company Code(s).
- **Local Mocked Users** ([`.cdsrc.json`](.cdsrc.json)):

| User / Password | Roles | `attr.CompanyCode` | Access Scope |
| :--- | :--- | :--- | :--- |
| `alice` / `alice` | `APClerk`, `APApprover` | `["1000"]` | Company Code `1000` (EUR) only |
| `bob` / `bob` | `APClerk`, `APApprover` | `["2000"]` | Company Code `2000` (USD) only |
| `claire` / `claire` | `APClerk`, `APApprover` | `["1000", "2000"]` | Both Company Codes (Global) |
| `david` / `david` | `APClerk` | `["1000"]` | CC `1000` Read & Analyze only (**cannot approve**) |

---

## Project Structure

```text
blocked-payment-agent/
├── app/blockedpayment/                   # 2-Page sap.f.DynamicPage SAPUI5 TypeScript App
│   └── webapp/
│       ├── view/
│       │   ├── Root.view.xml             # Page 1: Blocked Payments Worklist & KPI Header
│       │   └── InvoiceDetail.view.xml    # Page 2: AI Diagnosis, 3-Way Match & HITL Approval
│       ├── controller/
│       │   ├── Root.controller.ts
│       │   └── InvoiceDetail.controller.ts
│       └── model/formatter.ts
├── db/
│   ├── types.cds                         # Reusable scalar, enum, structured types & aspects
│   ├── data-model.cds                    # Modular CAP CDS entities (PO, GR, IR, Supplier+Bank, Audit)
│   └── data/                             # 9 CSV seed files across Company Codes 1000 & 2000
├── srv/
│   ├── BlockedPaymentService.cds         # Clean OData V4 service contract (/BlockedPaySRV)
│   ├── BlockedPaymentAuth.cds            # Separated @requires & @restrict annotations
│   ├── BlockedPaymentService.ts          # Thin CAP service wiring
│   ├── util/
│   │   └── CONSTANTS.ts                  # Model constants & types
│   └── src/
│       ├── handler/
│       │   └── blockedPaymentHandler.ts  # Secured action handlers (analyze & HITL approve)
│       ├── model/
│       │   └── modelConfig.ts            # LLM client factory
│       └── agent/
│           ├── state.ts                  # LangGraph Annotation.Root state & domain interfaces
│           ├── graph.ts                  # StateGraph wiring, conditional router & checkpointer
│           ├── prompts/
│           │   └── analysisPrompt.ts     # System/user prompt templates
│           └── nodes/
│               ├── fetchContextNode.ts   # Node 1: Blocked IR + Supplier + PO + GR + Tolerance loader
│               ├── verifyMatchNode.ts    # Node 2: Deterministic 3-way match & risk checks
│               ├── aiAnalyzeNode.ts      # Node 3: AI risk assessment + zod validation
│               ├── humanApprovalNode.ts  # Node 4: HITL interrupt() gate
│               └── finalizeDecisionNode.ts # Node 5: DB release/reject update & audit log
├── test/http/
│   └── BlockedPaymentService.http        # End-to-end REST Client test suite
├── .cdsrc.json                           # Local mocked auth with CompanyCode attributes
├── xs-security.json                      # SAP BTP XSUAA scopes, CompanyCode attribute & roles
└── mta.yaml                              # Multi-Target Application descriptor
```

---

## Seeded Test Scenarios

| Invoice | CoCode | Supplier | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- | :--- |
| `5105600101` | `1000` | TechCorp GmbH | Minor price variance (+40 EUR / +0.04%, within tolerance) | ⏸️ **HITL Pause** → Approvable by `alice` / `claire` |
| `5105600102` | `1000` | TechCorp GmbH | Major price variance (+2,000 EUR / +10%) | 🚫 **Auto-Rejected** by AI |
| `5105600103` | `1000` | TechCorp GmbH | Partial GR qty mismatch (GR 50+30=80 vs. IR 100) | 🚫 **Auto-Rejected** by AI |
| `5105600104` | `1000` | Nordic Hardware AG | 3-way match OK, but bank account changed 2 days ago | 🚫 **Auto-Rejected** (Fraud risk) |
| `5105600201` | `2000` | Apex Industrial Supply | Minor variance (+50 USD / +0.50%, within tolerance) | ⏸️ **HITL Pause** → Approvable by `bob` / `claire` |
| `5105600202` | `2000` | Pacific Logistics LLC | GR quality inspection `FAILED` | 🚫 **Auto-Rejected** (Quality hold) |

---

## Getting Started & Testing

### 1. Install Dependencies
```powershell
npm install
```

### 2. Deploy & Seed SQLite Database
```powershell
cds deploy --to sqlite:db.sqlite
```

### 3. Start the Application
```powershell
cds watch
```

### 4. Test via the SAPUI5 Workbench
Open `http://localhost:4004/blockedpayment/index.html` and sign in with any mock user (`alice`/`alice`, `bob`/`bob`, `claire`/`claire`, or `david`/`david`):
- Browse invoices scoped strictly to your `CompanyCode`.
- Open an invoice → click **Run AI Agent** to see the **AI Diagnosis**, **3-Way Match (PO vs. GR vs. IR)**, **Supplier Bank Accounts**, and **Activity Timeline**.
- On within-tolerance invoices (e.g., `5105600101`), click **Approve & Release Payment** to resume the HITL workflow and release the payment block.

### 5. Test via REST Client
Open [`test/http/BlockedPaymentService.http`](test/http/BlockedPaymentService.http) in VS Code to test Company Code row-level security, auto-reject flows, `403 Forbidden` role/cross-company checks, and HITL approval end-to-end.

*(To reset the database back to fresh `BLOCKED` invoices anytime, re-run `cds deploy --to sqlite:db.sqlite`.)*

---

## End-to-End Walkthrough & Screenshots

### 1. Blocked Payments Workbench (`sap.f.DynamicPage` Worklist)
Logged in as `claire` (`APClerk` + `APApprover`, Company Codes `1000` & `2000`), the worklist displays live KPI counters and all blocked invoices scoped to the user's authorized Company Codes:

![Blocked Payments Workbench - Initial State](docs/screenshots/01-worklist-initial.png)

---

### 2. Inspecting a Blocked Invoice Before Running the AI Agent
Opening **Invoice `5105600101`** (TechCorp GmbH, Company Code `1000`, `100,040.00 EUR`, blocked for `Price Variance`) shows the invoice header, supplier compliance status, **Invoice Line Items**, composed **Supplier Bank Accounts** (1:N), and a clean empty **3-Way Match** & **Activity Timeline**:

![Invoice 5105600101 - Blocked Overview](docs/screenshots/02-invoice-blocked-overview.png)

![Invoice Line Items](docs/screenshots/03-invoice-line-items.png)

![Composed Supplier Bank Accounts](docs/screenshots/04-supplier-bank-accounts.png)

![Empty Activity Timeline Before Agent Run](docs/screenshots/05-activity-timeline-empty.png)

---

### 3. Running the AI Agent (HITL Pause + 3-Way Match + Activity Timeline)
Clicking **Run AI Agent** executes the LangGraph workflow (`Documents Loaded` → `3-Way Match & Compliance Check` → `Payment Risk Assessment`):
- Detects a minor price variance of **+40 EUR (+0.04%)**, within Company Code `1000`'s tolerance (`2%` / `100 EUR`), with clean supplier and GR checks.
- Pauses in **`Pending Approval (HITL)`** state, highlights the upcoming early-payment cash discount date (`Dec 6, 2026`), and enables the green **Approve & Release Payment** button.

![AI Agent Analysis & Investigation Activity Timeline](docs/screenshots/06-ai-analysis-hitl-pause.png)

![Side-by-Side 3-Way Match (PO vs. GR vs. IR)](docs/screenshots/07-three-way-match-table.png)

![Invoice Line Items During Pending Approval](docs/screenshots/08-invoice-items-pending-hitl.png)

---

### 4. Role-Based Security Enforcement (`david` Blocked vs. `claire` Approved)

#### ❌ `david` (`APClerk` Only) Cannot Approve → `403 Forbidden`
When `david` (who only has the `APClerk` role and not `APApprover`) attempts to approve and release the payment block, the secured CAP action immediately rejects the request with **`Forbidden`**:

![David APClerk Forbidden Error](docs/screenshots/09-david-approval-forbidden.jpg)

#### ✅ `claire` (`APApprover`) Approves & Releases the Payment Block
When `claire` (`APApprover` with access to Company Codes `1000` & `2000`) clicks **Approve & Release Payment**, enters an approval comment (*"Approved the payment amount"*), and clicks **Confirm Release**, LangGraph resumes the paused HITL thread and removes the SAP payment block:

![Claire APApprover Confirmation Dialog](docs/screenshots/10-claire-approve-release-dialog.jpg)

---

### 5. Updated Worklist After Release
Returning to the **Blocked Payments Workbench**, the KPI strip updates automatically (`Blocked: 5`, `Released: 1`) and **Invoice `5105600101`** now shows the green **`Released`** status badge:

![Blocked Payments Workbench - Invoice Released](docs/screenshots/11-worklist-released.png)

---

### 6. AI Auto-Rejection Scenarios (No Manual Rejection Needed)

#### 🚫 Major Price Variance (+2,000 EUR / +10% — Invoice `5105600102`)
When **Invoice `5105600102`** (PO `400 EUR/unit` vs. IR `440 EUR/unit` for 50 monitors) is analyzed:
- The deterministic check flags a **+2,000 EUR (+10%)** variance breaching Company Code `1000`'s tolerance (`2%` / `100 EUR`).
- The conditional router **skips HITL approval** and automatically sets status to **`Auto-Rejected`** (`Risk Level: HIGH`, `Recommendation: REJECT`, `Decided By: AI_AGENT`) — keeping the payment blocked with zero manual effort.

![Auto-Reject Price Variance - AI Diagnosis & Activity Timeline](docs/screenshots/12-auto-reject-price-variance-timeline.jpg)

![Auto-Reject Price Variance - 3-Way Match Table Breached](docs/screenshots/13-auto-reject-price-variance-3way.png)

#### 🚨 Supplier Bank-Change Fraud Detection (Invoice `5105600104`)
Even when **PO = GR = IR** with **0 EUR price difference and 0 quantity difference** (`Tolerance: Within`), the agent inspects the supplier's composed bank accounts (`SupplierBankDetails`) and catches that **Nordic Hardware AG** changed its bank account on **`2026-12-03`** (within the **7-day fraud cooldown window**):
- Automatically sets **`Auto-Rejected`** (`Risk Level: HIGH`, `Recommendation: REJECT`, `Decided By: AI_AGENT`) and explains the fraud risk in plain English.

![Auto-Reject Supplier Bank-Change Fraud Risk](docs/screenshots/14-auto-reject-fraud-bank-change.png)

---

## Roadmap

- [x] **Frontend UI (`app/blockedpayment/`)**: 2-page `sap.f.DynamicPage` SAPUI5 TypeScript workbench with KPI header, AI Diagnosis panel, 3-Way Match comparison table, composed Bank Details tab, and secured HITL approval dialog.
- [ ] **Live SAP S/4HANA Integration**: Virtualize `Suppliers`, `PurchaseOrders`, `GoodsReceipts`, and `SupplierInvoices` with `@cds.persistence.skip` and connect to S/4HANA OData APIs.
- [ ] **Persistent SQLite Checkpointer**: Replace in-memory `MemorySaver` with a persistent SQLite checkpointer so paused HITL threads survive server restarts.
