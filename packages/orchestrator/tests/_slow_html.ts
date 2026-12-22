/** A document under every size cap whose parse is quadratic, so it runs for seconds unless the
 * clock stops it: each `<nobr>` searches the whole list of 50,000 distinct formatting elements
 * left open before it. */
export const SLOW_TO_PARSE = Array.from({ length: 50_000 }, (_, i) => `<b a=${i}>`).join("") +
  "<nobr></nobr>".repeat(30_000);
