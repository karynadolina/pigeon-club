import type { RingReplacement } from './types';

/**
 * A bird can lose its ring and get a new one, so one bird may be known under several ring
 * numbers. Replacements link rings into groups (union-find); every group is one bird.
 * The order in which replacements were reported does not matter.
 */
export class RingRegistry {
  private readonly parent = new Map<string, string>();
  private readonly groups = new Map<string, string[]>();

  constructor(replacements: Iterable<RingReplacement> = []) {
    for (const { oldRing, newRing } of replacements) this.union(oldRing, newRing);
    const byRoot = new Map<string, string[]>();
    for (const ring of this.parent.keys()) {
      const root = this.find(ring);
      const group = byRoot.get(root) ?? [];
      group.push(ring);
      byRoot.set(root, group);
    }
    for (const [root, group] of byRoot) this.groups.set(root, group.sort());
  }

  /** Stable identifier of the bird that wears (or wore) this ring. */
  birdId(ring: string): string {
    return this.rings(ring)[0]!;
  }

  /** Every ring number known for the bird, sorted. */
  rings(ring: string): string[] {
    if (!this.parent.has(ring)) return [ring];
    return this.groups.get(this.find(ring)) ?? [ring];
  }

  sameBird(a: string, b: string): boolean {
    return this.birdId(a) === this.birdId(b);
  }

  private find(ring: string): string {
    let root = ring;
    for (let next = this.parent.get(root); next !== undefined && next !== root; next = this.parent.get(root)) {
      root = next;
    }
    // path compression
    let current = ring;
    while (current !== root) {
      const next = this.parent.get(current)!;
      this.parent.set(current, root);
      current = next;
    }
    return root;
  }

  private union(a: string, b: string): void {
    if (!this.parent.has(a)) this.parent.set(a, a);
    if (!this.parent.has(b)) this.parent.set(b, b);
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.parent.set(rootA, rootB);
  }
}
