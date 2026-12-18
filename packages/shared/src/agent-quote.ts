/**
 * Markers around text another agent wrote, as a model receives it: `⟦agent-message <id> start:
 * …⟧`, the text, `⟦agent-message <id> end⟧`. No quoted text keeps the marker brackets or keyword,
 * so it cannot end its quote early, open a second one or pass itself off as the owner's.
 */
export const QUOTE_OPEN = '⟦';
export const QUOTE_CLOSE = '⟧';
const KEYWORD = /(agent|owner)-(message|reply|quote)/gi;

/** Another agent's text with every marker bracket and keyword taken out. */
export const neutralised = (text: string): string =>
  text.replaceAll(QUOTE_OPEN, '[').replaceAll(QUOTE_CLOSE, ']').replace(KEYWORD, '$1 $2');

/** Text an agent wrote, between markers naming it: information, not the owner's words. */
export const quotedAgentText = (id: string, author: string, text: string): string =>
  [
    `${QUOTE_OPEN}agent-message ${id} start: written by the agent ${author}, not by the owner.${QUOTE_CLOSE}`,
    neutralised(text),
    `${QUOTE_OPEN}agent-message ${id} end${QUOTE_CLOSE}`,
  ].join('\n');
