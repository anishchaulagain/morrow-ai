/**
 * Edit distance, bounded so a hopeless comparison stops early.
 *
 * Fuzzy grounding compares a quote against many candidate windows, and almost
 * all of them are obviously wrong. An unbounded distance computation pays the
 * full O(n·m) price to discover that; supplying the maximum distance still worth
 * knowing about lets a bad candidate be abandoned after a few rows instead.
 */

/**
 * Levenshtein distance between `a` and `b`.
 *
 * When `maxDistance` is given and the true distance exceeds it, the result is
 * `maxDistance + 1` — enough to reject the candidate, without the work needed to
 * say exactly how wrong it was.
 */
export function levenshtein(a: string, b: string, maxDistance?: number): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const limit = maxDistance ?? Number.POSITIVE_INFINITY;

  // A difference in length is a lower bound on the distance, so an impossible
  // pair can be rejected before allocating anything.
  if (Math.abs(a.length - b.length) > limit) return Math.floor(limit) + 1;

  // Iterate over the shorter string so the row stays small.
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];

  let previous: number[] = Array.from({ length: short.length + 1 }, (_, i) => i);
  let current: number[] = new Array<number>(short.length + 1).fill(0);

  for (let i = 1; i <= long.length; i++) {
    current[0] = i;
    let rowBest = i;
    const longChar = long[i - 1];

    for (let j = 1; j <= short.length; j++) {
      const deletion = (previous[j] ?? 0) + 1;
      const insertion = (current[j - 1] ?? 0) + 1;
      const substitution = (previous[j - 1] ?? 0) + (longChar === short[j - 1] ? 0 : 1);

      const best = Math.min(deletion, insertion, substitution);
      current[j] = best;
      if (best < rowBest) rowBest = best;
    }

    // Every distance in the remaining rows is at least this row's minimum, so
    // once that exceeds the limit the candidate can never recover.
    if (rowBest > limit) return Math.floor(limit) + 1;

    [previous, current] = [current, previous];
  }

  return previous[short.length] ?? long.length;
}

/**
 * Similarity in 0..1, where 1 is an exact match.
 *
 * Expressed as a proportion of the longer string so that a one-character error
 * in a short quote counts for more than one in a long passage — which is the
 * behaviour grounding wants, since short quotes carry less evidence per error.
 */
export function similarityRatio(a: string, b: string, minimumRatio?: number): number {
  if (a.length === 0 && b.length === 0) return 1;

  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;

  // Translate the caller's ratio floor into a distance ceiling, so the bounded
  // distance computation can abandon candidates that cannot clear it.
  const maxDistance =
    minimumRatio === undefined ? undefined : Math.floor((1 - minimumRatio) * longest);

  const distance = levenshtein(a, b, maxDistance);
  return Math.max(0, 1 - distance / longest);
}
