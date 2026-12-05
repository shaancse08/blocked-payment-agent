# SAP Blocked Payment Resolution Agent (CAP + LangGraph + SAP AI Core)

An enterprise-style **Agentic AI** application built on **SAP Cloud Application Programming Model (CAP)**, **LangGraph.js**, and **SAP AI Core Orchestration** to investigate and resolve **Blocked Supplier Payments** in SAP Procure-to-Pay (MM-IV / FI-AP).

---

## Business Problem

In SAP S/4HANA, a supplier invoice (**IR**) is automatically **blocked for payment** when verification fails or a risk flag exists:
- **Price Variance (`PO` vs. `IR`)**: Billed unit price or total exceeds company tolerance.
- **Quantity Variance (`GR` vs. `IR`)**: Supplier billed for more units than physically received at the warehouse (including partial deliveries).
- **Supplier Master & Fraud Risk**: Vendor is blocked, has an invalid Tax ID, or recently changed bank account details within the fraud cooldown window.
- **Quality Hold**: Goods Receipt (`GR`) failed or is still in quality inspection.

### How This Agent Solves It (Smart Gatekeeper + HITL)
1. **Deterministic Verification First (Zero LLM Math)**: Computes exact line-by-line **3-Way Match (PO vs. GR vs. IR)** variances, supplier risk checks, and GR quality checks against per-company `ToleranceConfigs`.
2. **SAP AI Core Orchestration Reasoning**: Generates a structured risk rating (`LOW` / `MEDIUM` / `HIGH`), recommendation (`APPROVE` / `REJECT`), and plain-English explanation.
3. **Policy-Driven Routing**:
   - **Real / Critical Difference** → Automatically kept **blocked / `REJECTED`** (`decidedBy = 'AI_AGENT'`). The user does **not** need to manually reject bad invoices.
   - **Minor / Within-Tolerance Difference** → Pauses at a **Human-in-the-Loop (HITL) `interrupt()`** (`PENDING_APPROVAL`) so an authorized `APApprover` can review the exact differences and click the secured **Approve** action to release the payment block.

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
[3. aiAnalyzeNode]          SAP AI Core Orchestration (gpt-4o-mini) -> Risk, Recommendation & AI Summary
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
> When an SAP S/4HANA system is available, those replicated entities can be **virtualized** using CAP's **`@cds.persistence.skip`** annotation (removing local DB tables) and delegated to live S/4HANA OData APIs (such as `API_SUPPLIERINVOICE_PROCESS_SRV`, `API_PURCHASEORDER_PROCESS_SRV`, `API_MATERIAL_DOCUMENT_SRV`, and `API_BUSINESS_PARTNER`) via `cds.connect.to(...)` — while keeping `ToleranceConfigs`, `AgentInvestigations`, and the entire LangGraph agent workflow unchanged!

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
├── app/                                  # (Planned) Frontend UI (SAP Fiori / UI5 workbench)
├── db/
│   ├── types.cds                         # Reusable scalar, enum, structured types & aspects
│   ├── data-model.cds                    # Modular CAP CDS entities (PO, GR, IR, Supplier+Bank, Audit)
│   └── data/                             # 9 CSV seed files across Company Codes 1000 & 2000
├── srv/
│   ├── BlockedPaymentService.cds         # Clean OData V4 service contract (/BlockedPaySRV)
│   ├── BlockedPaymentAuth.cds            # Separated @requires & @restrict annotations
│   ├── BlockedPaymentService.ts          # Thin CAP service wiring + dotenv bootstrap
│   ├── util/
│   │   └── CONSTANTS.ts                  # Model constants & types
│   └── src/
│       ├── handler/
│       │   └── blockedPaymentHandler.ts  # Secured action handlers (analyze & HITL approve)
│       ├── model/
│       │   └── modelConfig.ts            # SAP AI Core Orchestration client factory
│       └── agent/
│           ├── state.ts                  # LangGraph Annotation.Root state & domain interfaces
│           ├── graph.ts                  # StateGraph wiring, conditional router & checkpointer
│           ├── prompts/
│           │   └── analysisPrompt.ts     # System/user prompt templates
│           └── nodes/
│               ├── fetchContextNode.ts   # Node 1: Blocked IR + Supplier + PO + GR + Tolerance loader
│               ├── verifyMatchNode.ts    # Node 2: Deterministic 3-way match & risk checks
│               ├── aiAnalyzeNode.ts      # Node 3: SAP AI Core Orchestration + zod validation
│               ├── humanApprovalNode.ts  # Node 4: HITL interrupt() gate
│               └── finalizeDecisionNode.ts # Node 5: DB release/reject update & audit log
├── test/http/
│   └── BlockedPaymentService.http        # End-to-end REST Client test suite
├── .cdsrc.json                           # Local mocked auth with CompanyCode attributes
├── xs-security.json                      # SAP BTP XSUAA scopes, CompanyCode attribute & roles
└── .env                                  # SAP AI Core credentials (gitignored)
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

### 2. Configure SAP AI Core Credentials
Create a `.env` file in the project root (excluded from Git via `.gitignore`):
```env
AICORE_SERVICE_KEY='<your-sap-ai-core-service-key-json>'
AICORE_RESOURCE_GROUP=default
```

### 3. Deploy & Seed SQLite Database
```powershell
cds deploy --to sqlite:db.sqlite
```

### 4. Start the CAP Server
```powershell
cds watch
```

### 5. Run End-to-End Tests
Open [`test/http/BlockedPaymentService.http`](test/http/BlockedPaymentService.http) in VS Code (with the REST Client extension):
1. Run **#1–#3** to verify `xssec` Company Code isolation (`alice` → `1000`, `bob` → `2000`, `claire` → both).
2. Run **#6–#8** to test **AI Auto-Reject** scenarios (watch live node traces in the `cds watch` terminal).
3. Run **#9** to trigger a **HITL Pause** (`PENDING_APPROVAL` + `threadId`).
4. Run **#10a** (`david`) and **#10b** (`bob`) to verify **`403 Forbidden`** role and cross-company checks.
5. Run **#10c** (`alice`) to resume LangGraph and **release the payment block** (`RELEASED`).
6. Run **#11** to inspect the persisted audit log in `AgentInvestigations`.

*(To reset the database back to fresh `BLOCKED` invoices anytime, re-run `cds deploy --to sqlite:db.sqlite`.)*

---

## Roadmap

- [ ] **Frontend UI (`app/`)**: Build an interactive SAP Fiori / UI5 (or web workbench) dashboard to view blocked invoices by Company Code, inspect side-by-side PO vs. GR vs. IR differences, view AI reasoning, and approve releases with one click.
- [ ] **Live SAP S/4HANA Integration**: Virtualize `Suppliers`, `PurchaseOrders`, `GoodsReceipts`, and `SupplierInvoices` with `@cds.persistence.skip` and connect to S/4HANA OData APIs.
- [ ] **Persistent SQLite Checkpointer**: Replace in-memory `MemorySaver` with a persistent SQLite checkpointer so paused HITL threads survive server restarts.
