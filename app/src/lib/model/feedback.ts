// Feedback Send N feeds Feedback Return N inside the device, with no cable on the grid: the one way a
// signal can travel back to the left. gridToChain only follows cables, so the chain never has these
// links; the chain view draws them separately, in their own style.
import type { Chain, Edge } from './types';

/** Gen-3 effect ids (FM3, FM9, Axe-Fx III): Feedback Send 1–4, then Feedback Return 1–4. */
export const FEEDBACK_SEND = 182;
export const FEEDBACK_RETURN = 186;
const PAIRS = 4;

export const isFeedbackSend = (id: number) => id >= FEEDBACK_SEND && id < FEEDBACK_SEND + PAIRS;
export const isFeedbackReturn = (id: number) => id >= FEEDBACK_RETURN && id < FEEDBACK_RETURN + PAIRS;

/** Send N → Return N, for every pair the chain has both blocks of. */
export function feedbackLinks(chain: Chain): Edge[] {
  const ids = new Set(chain.blocks.map((b) => b.id));
  const links: Edge[] = [];
  for (let k = 0; k < PAIRS; k++) if (ids.has(FEEDBACK_SEND + k) && ids.has(FEEDBACK_RETURN + k)) links.push({ from: FEEDBACK_SEND + k, to: FEEDBACK_RETURN + k });
  return links;
}
