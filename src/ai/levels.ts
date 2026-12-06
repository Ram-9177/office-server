/**
 * AI levels (Batch 20, Sri, 6 December 2026: "model — low, medium, top, topmost — so that use reduces").
 *
 * People pick a level, not a model name: Low for everyday questions, up to Topmost for what really
 * matters. Each model of the office's AI company sits at one level, worked out from its name. The admin
 * sets the highest level anyone may pick (setting `ai.most_level`); the app's own work done by itself
 * (summaries, tag suggestions) and any question with no level picked use the cheapest model there is.
 */
export const LEVELS = ['low', 'medium', 'top', 'topmost'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_WORDS: Record<Level, { name: string; says: string; cost: string }> = {
  low: { name: 'Low', says: 'Quick and cheapest: everyday questions', cost: '₹' },
  medium: { name: 'Medium', says: 'Careful: drafting and checking', cost: '₹₹' },
  top: { name: 'Top', says: 'Most careful: legal and money papers', cost: '₹₹₹' },
  topmost: {
    name: 'Topmost',
    says: 'The best there is: only when it really matters',
    cost: '₹₹₹₹',
  },
};

/** The level of a model, from its name. A name not known sits at Medium. */
export function levelOf(provider: 'claude' | 'openai' | 'gemini', id: string): Level {
  const name = id.toLowerCase();
  if (provider === 'claude') {
    if (name.includes('haiku')) return 'low';
    if (name.includes('sonnet')) return 'medium';
    if (name.includes('opus')) return 'top';
    if (name.includes('fable') || name.includes('mythos')) return 'topmost';
    return 'medium';
  }
  if (provider === 'gemini') {
    if (name.includes('lite')) return 'low';
    if (name.includes('ultra') || name.includes('deep')) return 'topmost';
    if (name.includes('pro')) return 'top';
    if (name.includes('flash')) return 'medium';
    return 'medium';
  }
  if (/nano|mini|lite/.test(name)) return 'low';
  if (/-pro\b|deep-research/.test(name)) return 'topmost';
  if (/astra|gpt-6|^o\d/.test(name)) return 'top';
  return 'medium';
}

export const levelRank = (level: Level) => LEVELS.indexOf(level) + 1;
