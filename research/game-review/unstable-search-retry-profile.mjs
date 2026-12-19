import {planUnstableRetry} from './unstable-search-recovery-plan.mjs';

const validNodes = n => Number.isSafeInteger(n) && n >= 1000 && n <= 50000;

// Embed an enabled profile in the reviewer's existing authenticated continuation
// state. Omission is the legacy/off profile. Never accept it from MCP input.
export function retryProfile({enabled, nodes, operatorCap, special} = {}) {
  if (enabled !== true || special !== false || !validNodes(nodes) || !validNodes(operatorCap)) return undefined;
  return Object.freeze({version: 1, nodes: Math.min(nodes, operatorCap)});
}

// Call only after the reviewer has authenticated and decoded its continuation.
export function validRetryResume(authenticatedProfile, effectiveProfile) {
  if (authenticatedProfile === undefined || effectiveProfile === undefined)
    return authenticatedProfile === effectiveProfile;
  const valid = p => p != null && Object.keys(p).length === 2 && p.version === 1 && validNodes(p.nodes);
  return valid(authenticatedProfile) && valid(effectiveProfile) && authenticatedProfile.nodes === effectiveProfile.nodes;
}

// Instantiate once per page. The caller owns the authoritative reservation
// ledger; the gate never manufactures capacity or refunds a failed attempt.
export function createRetryPageGate({profile, originalNodes, special, reserve} = {}) {
  let attempted = false;
  return ({quality, stopped, operatorCap, pageSearchesLeft, admissionSearchesLeft, remainingMs} = {}) => {
    if (attempted || !profile || !validRetryResume(profile, profile) || special !== false ||
        typeof reserve !== 'function' || !validNodes(operatorCap)) return null;
    const plan = planUnstableRetry({
      enabled: true, quality, stopped, priorNodes: originalNodes, requestedNodes: profile.nodes,
      cap: operatorCap, pageSearchesLeft, admissionSearchesLeft, remainingMs,
    });
    if (!plan || plan.nodes !== profile.nodes) return null;
    attempted = true;
    const reservation = {...plan, nodesToReserve: 2 * plan.nodes};
    return reserve(Object.freeze(reservation)) === true ? Object.freeze(reservation) : null;
  };
}
