import { END, MemorySaver, START, StateGraph } from "@langchain/langgraph";
import { BlockedPaymentState, type BlockedPaymentGraphState } from "./state.js";
import { fetchContextNode } from "./nodes/fetchContextNode.js";
import { verifyMatchNode } from "./nodes/verifyMatchNode.js";
import { aiAnalyzeNode } from "./nodes/aiAnalyzeNode.js";
import { humanApprovalNode } from "./nodes/humanApprovalNode.js";
import { finalizeDecisionNode } from "./nodes/finalizeDecisionNode.js";

/** Named LangGraph node identifiers */
export const GRAPH_NODES = {
  FETCH_CONTEXT: "fetchContext",
  VERIFY_MATCH: "verifyMatch",
  AI_ANALYZE: "aiAnalyze",
  HUMAN_APPROVAL: "humanApproval",
  FINALIZE_DECISION: "finalizeDecision",
} as const;

/**
 * Conditional router after AI analysis:
 *  - Real/critical difference OR AI recommends REJECT -> auto-reject directly
 *    in `finalizeDecision` (user does not need to manually reject).
 *  - Minor/reviewable difference AND AI recommends APPROVE -> pause in
 *    `humanApproval` (HITL) and wait for the user's secured Approve click.
 */
function routeAfterAnalysis(state: BlockedPaymentGraphState): string {
  if (state.varianceSummary.isRealDifference || state.recommendation === "REJECT") {
    console.log(
      `[Router] Real difference or REJECT detected -> routing directly to '${GRAPH_NODES.FINALIZE_DECISION}' (AUTO-REJECT).`
    );
    return GRAPH_NODES.FINALIZE_DECISION;
  }
  console.log(
    `[Router] Minor/reviewable difference -> routing to '${GRAPH_NODES.HUMAN_APPROVAL}' (HITL PAUSE).`
  );
  return GRAPH_NODES.HUMAN_APPROVAL;
}

/** Shared checkpointer that persists paused HITL threads by thread_id */
export const checkpointer = new MemorySaver();

/**
 * Compiled LangGraph StateGraph for SAP Blocked Payment resolution.
 *
 * Flow:
 *   START -> fetchContext -> verifyMatch -> aiAnalyze
 *     ├── (real difference / REJECT) ──► finalizeDecision -> END
 *     └── (minor diff / APPROVE)     ──► humanApproval (interrupt) -> finalizeDecision -> END
 */
const workflow = new StateGraph(BlockedPaymentState)
  .addNode(GRAPH_NODES.FETCH_CONTEXT, fetchContextNode)
  .addNode(GRAPH_NODES.VERIFY_MATCH, verifyMatchNode)
  .addNode(GRAPH_NODES.AI_ANALYZE, aiAnalyzeNode)
  .addNode(GRAPH_NODES.HUMAN_APPROVAL, humanApprovalNode)
  .addNode(GRAPH_NODES.FINALIZE_DECISION, finalizeDecisionNode)
  .addEdge(START, GRAPH_NODES.FETCH_CONTEXT)
  .addEdge(GRAPH_NODES.FETCH_CONTEXT, GRAPH_NODES.VERIFY_MATCH)
  .addEdge(GRAPH_NODES.VERIFY_MATCH, GRAPH_NODES.AI_ANALYZE)
  .addConditionalEdges(GRAPH_NODES.AI_ANALYZE, routeAfterAnalysis, {
    [GRAPH_NODES.HUMAN_APPROVAL]: GRAPH_NODES.HUMAN_APPROVAL,
    [GRAPH_NODES.FINALIZE_DECISION]: GRAPH_NODES.FINALIZE_DECISION,
  })
  .addEdge(GRAPH_NODES.HUMAN_APPROVAL, GRAPH_NODES.FINALIZE_DECISION)
  .addEdge(GRAPH_NODES.FINALIZE_DECISION, END);

export const blockedPaymentGraph = workflow.compile({ checkpointer });
