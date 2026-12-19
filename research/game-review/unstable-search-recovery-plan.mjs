// Research only; no production caller. Run the adjacent test with node --test.
// Caller must pass effective operator/admission ceilings, not a requested client
// profile. Reserve two searches and their node allowance before engaging the
// engine; if the shared engine budget cannot reserve them, do not retry.
// Integrating the planner also needs a signed continuation profile, one retry
// max per page, exact same-root evidence validation, and separate receipts.
// This only plans work; it neither scores a move nor chooses engine evidence.
export function planUnstableRetry({enabled=false, quality, stopped, priorNodes, requestedNodes, cap, pageSearchesLeft, admissionSearchesLeft, remainingMs}={}) {
  if(enabled!==true || stopped!==false || quality?.category!=='unclassified' ||
    quality?.status!=='unstable-search-order' || !Number.isSafeInteger(quality.legalMoveCount) ||
    quality.legalMoveCount<2 || ![priorNodes,requestedNodes,cap,pageSearchesLeft,admissionSearchesLeft,remainingMs].every(Number.isSafeInteger) ||
    priorNodes<1000 || cap>50000 || pageSearchesLeft<2 || admissionSearchesLeft<2 || remainingMs<=1000) return null;
  const nodes=Math.min(requestedNodes,cap);
  return nodes>priorNodes ? {nodes, searchesToReserve:2, timeoutMs:remainingMs-100} : null;
}
