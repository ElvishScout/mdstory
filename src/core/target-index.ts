import type { Section } from "./section.js";

/** Pattern lengths up to this threshold get their own exact suffix bucket by default. */
export const DEFAULT_TARGET_BUCKET_LENGTH = 3;

const HASH_BASE_1 = 0x9e3779b1;
const HASH_BASE_2 = 0x85ebca6b;

/** Exact suffix bucket for one pattern length. */
interface SuffixBucket {
  /** Candidate node `tin`s, sorted ascending (nodes whose path ends with this suffix). */
  tins: number[];
  /** Base size of the iterative segment tree over `tins`. */
  size: number;
  /** Segment tree storing the best `tin` by `(depth, tin)`; `-1` for padding. */
  seg: number[];
}

/** Options for {@link TargetIndex}. */
export interface TargetIndexOptions {
  /**
   * Maximum pattern length (in dot-separated segments) that gets an exact
   * bucket. Longer patterns reuse the suffix bucket of this length. Defaults
   * to {@link DEFAULT_TARGET_BUCKET_LENGTH}.
   */
  maxBucketLength?: number;
}

/**
 * Threshold-based suffix index for navigation target lookup.
 *
 * A target is split on `.` into a pattern `P` of length `m`. A Section `x`
 * matches when its full path from the root ends with `P`. The search locks the
 * deepest ancestor subtree of the start node that contains a match, then picks
 * the match BFS visits first: smallest `depth`, then smallest `tin`.
 *
 * Index layout:
 * - Original tree preorder `tin`/`tout`, `depth`, binary-lifting ancestors and
 *   prefix path hashes are computed once in O(N log N).
 * - Exact buckets are built lazily per pattern length `m <= maxBucketLength`:
 *   O(N) time and memory each, cached for the lifetime of this index.
 * - Longer patterns (`m > maxBucketLength`) reuse the suffix bucket of length
 *   `maxBucketLength` as a superset filter and verify the full pattern, so no
 *   per-length bucket is ever built for longer targets.
 */
export class TargetIndex {
  /** Maximum pattern length that gets an exact bucket. */
  readonly maxBucketLength: number;

  /** Section per original tree `tin`. */
  private readonly nodes: Section[];
  /** Depth from the synthetic root (root = 0) per `tin`. */
  private readonly depth: number[];
  /** Subtree end `tin` (inclusive) per `tin`. */
  private readonly tout: number[];
  /** Section → `tin`. */
  private readonly tinBySection: Map<Section, number>;
  /** Known id labels → hash code; also membership check for quick rejection. */
  private readonly ids: Map<string, number>;
  /** Prefix path hash 1 per `tin` (root is empty path with hash 0). */
  private readonly h1: number[];
  /** Prefix path hash 2 per `tin`. */
  private readonly h2: number[];
  /** Hash base powers up to `maxDepth`. */
  private readonly pow1: number[];
  private readonly pow2: number[];
  /** Binary-lifting ancestor table. */
  private readonly up: number[][];
  /** Maximum tree depth (longest possible matchable pattern). */
  private readonly maxDepth: number;
  /** Lazily built exact buckets by length. */
  private readonly bucketCache = new Map<number, Map<string, SuffixBucket>>();

  constructor(root: Section, options: TargetIndexOptions = {}) {
    const requested = options.maxBucketLength ?? DEFAULT_TARGET_BUCKET_LENGTH;
    this.maxBucketLength = Math.max(1, Math.floor(Number.isFinite(requested) ? requested : DEFAULT_TARGET_BUCKET_LENGTH));

    // ── Original tree DFS: tin/tout, depth, path ids/hashes ────────────────
    const nodes: Section[] = [];
    const depth: number[] = [];
    const parentTin: number[] = [];
    const tout: number[] = [];
    const tinBySection = new Map<Section, number>();
    const childrenTin: number[][] = [];
    const ids = new Map<string, number>();
    const h1: number[] = [];
    const h2: number[] = [];

    const pushNode = (section: Section, parent: number, d: number): number => {
      const tin = nodes.length;
      nodes.push(section);
      depth.push(d);
      parentTin.push(parent);
      tout.push(-1);
      tinBySection.set(section, tin);
      childrenTin.push([]);

      let code = ids.get(section.id);
      if (code === undefined) {
        code = ids.size + 1;
        ids.set(section.id, code);
      }
      if (parent === -1) {
        h1.push(0);
        h2.push(0);
      } else {
        h1.push((Math.imul(h1[parent], HASH_BASE_1) + code) >>> 0);
        h2.push((Math.imul(h2[parent], HASH_BASE_2) + code) >>> 0);
      }
      if (parent !== -1) {
        childrenTin[parent].push(tin);
      }
      return tin;
    };

    const rootTin = pushNode(root, -1, 0);
    const frames: Array<{ section: Section; tin: number; nextChild: number }> = [
      { section: root, tin: rootTin, nextChild: 0 },
    ];
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      if (frame.nextChild < frame.section.children.length) {
        const child = frame.section.children[frame.nextChild];
        frame.nextChild++;
        const childTin = pushNode(child, frame.tin, depth[frame.tin] + 1);
        frames.push({ section: child, tin: childTin, nextChild: 0 });
      } else {
        tout[frame.tin] = nodes.length - 1;
        frames.pop();
      }
    }

    const nodeCount = nodes.length;
    let maxDepth = 0;
    for (const d of depth) {
      if (d > maxDepth) {
        maxDepth = d;
      }
    }

    const liftLevels = Math.max(1, Math.ceil(Math.log2(Math.max(nodeCount, 2))) + 1);
    const up: number[][] = [parentTin.map((p) => (p === -1 ? 0 : p))];
    for (let j = 1; j < liftLevels; j++) {
      const prev = up[j - 1];
      const cur = new Array<number>(nodeCount);
      for (let v = 0; v < nodeCount; v++) {
        cur[v] = prev[prev[v]];
      }
      up.push(cur);
    }

    const pow1 = new Array<number>(maxDepth + 1);
    const pow2 = new Array<number>(maxDepth + 1);
    pow1[0] = 1;
    pow2[0] = 1;
    for (let i = 1; i <= maxDepth; i++) {
      pow1[i] = Math.imul(pow1[i - 1], HASH_BASE_1) >>> 0;
      pow2[i] = Math.imul(pow2[i - 1], HASH_BASE_2) >>> 0;
    }

    this.nodes = nodes;
    this.depth = depth;
    this.tout = tout;
    this.tinBySection = tinBySection;
    this.ids = ids;
    this.h1 = h1;
    this.h2 = h2;
    this.pow1 = pow1;
    this.pow2 = pow2;
    this.up = up;
    this.maxDepth = maxDepth;
  }

  /**
   * Eagerly builds suffix buckets for the given pattern lengths.
   *
   * A length above {@link maxBucketLength} warms the threshold suffix bucket
   * used by long patterns; lengths above the deepest tree path are ignored.
   */
  warmup(lengths: number[]): void {
    for (const raw of lengths) {
      if (!Number.isFinite(raw)) {
        continue;
      }
      const requested = Math.floor(raw);
      if (requested <= 0 || requested > this.maxDepth) {
        continue;
      }
      this.getBuckets(Math.min(requested, this.maxBucketLength));
    }
  }

  /**
   * Finds the navigation target for `pattern` from `start`, or `null` if no
   * Section matches.
   */
  query(start: Section, pattern: string[]): Section | null {
    const m = pattern.length;
    if (m === 0 || m > this.maxDepth) {
      return null;
    }
    for (const label of pattern) {
      if (!this.ids.has(label)) {
        return null;
      }
    }

    const [ph1, ph2] = this.hashSequence(pattern);
    const startTin = this.tinBySection.get(start) ?? 0;

    if (m <= this.maxBucketLength) {
      return this.queryExact(startTin, pattern, ph1, ph2);
    }
    return this.queryLong(startTin, pattern, ph1, ph2);
  }

  /** Exact-bucket path for patterns of length `m <= maxBucketLength`. */
  private queryExact(startTin: number, pattern: string[], ph1: number, ph2: number): Section | null {
    const buckets = this.getBuckets(pattern.length);
    const bucket = buckets.get(hashKey(ph1, ph2));
    if (!bucket) {
      return null;
    }

    let lo = 0;
    let hi = this.depth[startTin];
    let bestTin = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const ancestor = this.ancestorAtDepth(startTin, mid);
      const range = rangeBounds(bucket.tins, ancestor, this.tout[ancestor]);
      if (range) {
        bestTin = this.bucketBest(bucket, range[0], range[1]);
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (bestTin === -1) {
      return null;
    }
    if (this.matchesExact(bestTin, pattern)) {
      return this.nodes[bestTin];
    }
    // Hash collision guard: fall back to an exact scan.
    return this.fallbackQuery(startTin, pattern);
  }

  /** Long-pattern path: reuse the threshold suffix bucket and filter candidates. */
  private queryLong(startTin: number, pattern: string[], ph1: number, ph2: number): Section | null {
    const m = pattern.length;
    const maxLen = this.maxBucketLength;
    const suffix = pattern.slice(m - maxLen);
    const [sh1, sh2] = this.hashSequence(suffix);
    const buckets = this.getBuckets(maxLen);
    const bucket = buckets.get(hashKey(sh1, sh2));
    if (!bucket) {
      return null;
    }

    const filtered: number[] = [];
    for (const tin of bucket.tins) {
      if (this.matchesHashedSuffix(tin, m, ph1, ph2)) {
        filtered.push(tin);
      }
    }
    if (filtered.length === 0) {
      return null;
    }

    const bestTin = this.bestFromFiltered(startTin, filtered);
    if (bestTin === -1) {
      return null;
    }
    if (this.matchesExact(bestTin, pattern)) {
      return this.nodes[bestTin];
    }
    // Hash collision guard: fall back to an exact scan.
    return this.fallbackQuery(startTin, pattern);
  }

  /** Lazily builds (and caches) the exact buckets for one pattern length. */
  private getBuckets(m: number): Map<string, SuffixBucket> {
    let buckets = this.bucketCache.get(m);
    if (!buckets) {
      buckets = this.buildBuckets(m);
      this.bucketCache.set(m, buckets);
    }
    return buckets;
  }

  /** Builds all suffix buckets for length `m` in O(N). */
  private buildBuckets(m: number): Map<string, SuffixBucket> {
    const buckets = new Map<string, SuffixBucket>();
    const pathH1 = new Array<number>(this.maxDepth + 1);
    const pathH2 = new Array<number>(this.maxDepth + 1);
    const pow1m = this.pow1[m];
    const pow2m = this.pow2[m];

    for (let tin = 0; tin < this.nodes.length; tin++) {
      const d = this.depth[tin];
      pathH1[d] = this.h1[tin];
      pathH2[d] = this.h2[tin];
      if (d < m) {
        continue;
      }
      const suf1 = (this.h1[tin] - Math.imul(pathH1[d - m], pow1m)) >>> 0;
      const suf2 = (this.h2[tin] - Math.imul(pathH2[d - m], pow2m)) >>> 0;
      const key = hashKey(suf1, suf2);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { tins: [], size: 0, seg: [] };
        buckets.set(key, bucket);
      }
      bucket.tins.push(tin);
    }

    for (const bucket of buckets.values()) {
      const k = bucket.tins.length;
      let size = 1;
      while (size < k) {
        size <<= 1;
      }
      const seg = new Array<number>(size * 2).fill(-1);
      for (let i = 0; i < k; i++) {
        seg[size + i] = bucket.tins[i];
      }
      for (let i = size - 1; i >= 1; i--) {
        seg[i] = this.better(seg[i * 2], seg[i * 2 + 1]);
      }
      bucket.size = size;
      bucket.seg = seg;
    }
    return buckets;
  }

  /** Best `tin` on `bucket.tins[left..right]`, by `(depth, tin)`. */
  private bucketBest(bucket: SuffixBucket, left: number, right: number): number {
    let l = left + bucket.size;
    let r = right + bucket.size;
    let best = -1;
    while (l <= r) {
      if ((l & 1) === 1) {
        best = this.better(best, bucket.seg[l]);
        l++;
      }
      if ((r & 1) === 0) {
        best = this.better(best, bucket.seg[r]);
        r--;
      }
      l >>= 1;
      r >>= 1;
    }
    return best;
  }

  /**
   * On an already filtered, `tin`-sorted candidate list, locks the deepest
   * ancestor subtree containing a candidate and returns its best node.
   */
  private bestFromFiltered(startTin: number, filtered: number[]): number {
    let lo = 0;
    let hi = this.depth[startTin];
    let bestParent = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const ancestor = this.ancestorAtDepth(startTin, mid);
      const left = lowerBound(filtered, ancestor);
      if (left < filtered.length && filtered[left] <= this.tout[ancestor]) {
        bestParent = ancestor;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (bestParent === -1) {
      return -1;
    }

    const left = lowerBound(filtered, bestParent);
    const right = upperBound(filtered, this.tout[bestParent]) - 1;
    let best = filtered[left];
    for (let i = left + 1; i <= right; i++) {
      best = this.better(best, filtered[i]);
    }
    return best;
  }

  /** Emergency exact scan used only if a hash collision is detected. */
  private fallbackQuery(startTin: number, pattern: string[]): Section | null {
    const m = pattern.length;
    const filtered: number[] = [];
    for (let tin = 1; tin < this.nodes.length; tin++) {
      if (this.depth[tin] >= m && this.matchesExact(tin, pattern)) {
        filtered.push(tin);
      }
    }
    if (filtered.length === 0) {
      return null;
    }
    const bestTin = this.bestFromFiltered(startTin, filtered);
    return bestTin === -1 ? null : this.nodes[bestTin];
  }

  /** Whether the node's full path ends with `pattern`, checked exactly. */
  private matchesExact(tin: number, pattern: string[]): boolean {
    let current: Section | null = this.nodes[tin];
    for (let i = pattern.length - 1; i >= 0; i--) {
      if (!current || current.parent === null || current.id !== pattern[i]) {
        return false;
      }
      current = current.parent;
    }
    return true;
  }

  /** O(log N) hashed suffix check for filtering long patterns. */
  private matchesHashedSuffix(tin: number, m: number, ph1: number, ph2: number): boolean {
    if (this.depth[tin] < m) {
      return false;
    }
    const ancestor = this.jumpUp(tin, m);
    const suf1 = (this.h1[tin] - Math.imul(this.h1[ancestor], this.pow1[m])) >>> 0;
    if (suf1 !== ph1) {
      return false;
    }
    const suf2 = (this.h2[tin] - Math.imul(this.h2[ancestor], this.pow2[m])) >>> 0;
    return suf2 === ph2;
  }

  private hashSequence(sequence: string[]): [number, number] {
    let h1 = 0;
    let h2 = 0;
    for (const label of sequence) {
      const code = this.ids.get(label)!;
      h1 = (Math.imul(h1, HASH_BASE_1) + code) >>> 0;
      h2 = (Math.imul(h2, HASH_BASE_2) + code) >>> 0;
    }
    return [h1, h2];
  }

  /** Lifts `tin` to its ancestor at `targetDepth`. */
  private ancestorAtDepth(tin: number, targetDepth: number): number {
    return this.jumpUp(tin, this.depth[tin] - targetDepth);
  }

  /** Lifts `tin` `steps` ancestors upward. */
  private jumpUp(tin: number, steps: number): number {
    let node = tin;
    let level = 0;
    while (steps > 0) {
      if ((steps & 1) === 1) {
        node = this.up[level][node];
      }
      steps >>= 1;
      level++;
    }
    return node;
  }

  /** Better candidate by smaller depth, then smaller tin. */
  private better(a: number, b: number): number {
    if (a === -1) {
      return b;
    }
    if (b === -1) {
      return a;
    }
    if (this.depth[a] !== this.depth[b]) {
      return this.depth[a] < this.depth[b] ? a : b;
    }
    return a < b ? a : b;
  }
}

function hashKey(h1: number, h2: number): string {
  return `${h1},${h2}`;
}

/** Inclusive index bounds of values in `[lo, hi]` inside a sorted array, or null. */
function rangeBounds(sorted: number[], lo: number, hi: number): [number, number] | null {
  const left = lowerBound(sorted, lo);
  if (left >= sorted.length || sorted[left] > hi) {
    return null;
  }
  return [left, upperBound(sorted, hi) - 1];
}

/** First index whose value is >= target. */
function lowerBound(sorted: number[], target: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/** First index whose value is > target. */
function upperBound(sorted: number[], target: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}
