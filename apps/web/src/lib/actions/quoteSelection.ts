import { quoteText, type Quote, type QuoteSource } from '../core/quotes.ts';

/** Marks an element whose text can be quoted; its value is the `QuoteSource` as JSON. */
export const QUOTE_SOURCE_ATTR = 'data-quote-source';

/** The attribute value for a quotable element. */
export const quoteSourceAttr = (source: QuoteSource): string => JSON.stringify(source);

const sourceElement = (node: Node | null): Element | null => {
  const element = node instanceof Element ? node : (node?.parentElement ?? null);
  return element?.closest(`[${QUOTE_SOURCE_ATTR}]`) ?? null;
};

export interface SelectedQuote {
  readonly quote: Quote;
  /** The selection's last line box, which the Quote button sits under. */
  readonly rect: DOMRect;
  /** Every line box of the selection, which the button must not cover. */
  readonly rects: readonly DOMRect[];
  /** The whole selection's box, which the button centres on. */
  readonly bounds: DOMRect;
}

/**
 * The page's text selection as a quote, when it lies inside one quotable element within `root`;
 * null for none, or a selection across several.
 */
export const selectedQuote = (root: Element): SelectedQuote | null => {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const holder = sourceElement(range.startContainer);
  if (!holder || holder !== sourceElement(range.endContainer) || !root.contains(holder)) {
    return null;
  }
  let source: QuoteSource;
  try {
    source = JSON.parse(holder.getAttribute(QUOTE_SOURCE_ATTR) ?? '') as QuoteSource;
  } catch {
    return null;
  }
  const text = quoteText(selection.toString());
  if (text === '') return null;
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  const bounds = range.getBoundingClientRect();
  return { quote: { source, text }, rect: rects.at(-1) ?? bounds, rects, bounds };
};

/** Presses the Quote button shown for the page's selection; false when none shows. */
export const quoteSelection = (): boolean => {
  const button = document.querySelector<HTMLButtonElement>('[data-quote-button]');
  if (!button) return false;
  button.click();
  return true;
};
