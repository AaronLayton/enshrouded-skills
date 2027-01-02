// Moving things between chests, and sorting them. Nothing here makes or loses an
// item: every function gives back the same things in other slots.
import { PLAIN, type Chest, type Slots, type Stack } from "./world";

/** In the order tidied chests go through them; tools/build-storage.py has the same list. */
export const GROUPS = ["weapon", "armor", "jewel", "ammo", "potion", "food", "mineral", "plant", "creature", "block", "furniture", "tool", "keepsake"] as const;
export type Group = (typeof GROUPS)[number];
/** Crafting takes from magic chests by itself, so these belong in them. */
const FOR_CRAFTING: ReadonlySet<Group> = new Set(["food", "mineral", "plant", "creature", "block"]);

/** What sorting has to know about an item. */
export type Know = { stack: (id: number) => number; group: (id: number) => Group; name: (id: number) => string; level: (stack: Stack) => number };
export type Spot = { chest: number; slot: number };

export const isFull = (stack: Stack | null): stack is Stack => !!stack && stack.count > 0;
export const used = (slots: Slots) => slots.filter(isFull).length;
const kindOf = (stack: Stack) => `${stack.id}/${stack.tail}`;
export const sameThing = (a: Stack, b: Stack) => kindOf(a) === kindOf(b);

const order = (know: Know) => (a: Stack, b: Stack) =>
  GROUPS.indexOf(know.group(a.id)) - GROUPS.indexOf(know.group(b.id)) || (know.stack(a.id) === 1 && know.stack(b.id) === 1 ? know.level(b) - know.level(a) : 0) ||
  know.name(a.id).localeCompare(know.name(b.id)) || a.id - b.id || b.count - a.count;

/** The same things in as few stacks as the game allows. */
export const merge = (stacks: readonly Stack[], know: Know): Stack[] => {
  const piles = new Map<string, Stack[]>();
  for (const stack of stacks) piles.set(kindOf(stack), [...(piles.get(kindOf(stack)) ?? []), stack]);
  return [...piles.values()].flatMap((pile) => {
    const most = know.stack(pile[0].id);
    // Single pieces stay single, and a stack a mod made higher is left alone.
    if (most <= 1 || pile.length === 1 || pile.some((s) => s.count > most)) return pile;
    const all = pile.reduce((sum, s) => sum + s.count, 0);
    return Array.from({ length: Math.ceil(all / most) }, (_, i) => ({ ...pile[0], count: Math.min(most, all - i * most) }));
  });
};
const fill = (stacks: readonly Stack[], size: number): Slots => Array.from({ length: size }, (_, i) => stacks[i] ?? null);

/** One chest put in order. */
export const tidyChest = (slots: Slots, know: Know): Slots => fill(merge(slots.filter(isFull), know).sort(order(know)), slots.length);

/** Every kind of thing in chests of its own, crafting goods in magic ones, and as
 *  near as may be to where most of it lies already. */
export const tidyAll = (chests: readonly Pick<Chest, "magic" | "place">[], contents: readonly Slots[], chosen: readonly number[], know: Know): Slots[] => {
  const stacks = merge(chosen.flatMap((i) => contents[i].filter(isFull)), know).sort(order(know));
  const held = new Map(chosen.map((i) => [i, new Map<Group, number>()]));
  for (const i of chosen) for (const stack of contents[i]) if (isFull(stack)) held.get(i)!.set(know.group(stack.id), (held.get(i)!.get(know.group(stack.id)) ?? 0) + 1);
  const room = (i: number) => contents[i].length - out.get(i)!.length;
  const out = new Map(chosen.map((i) => [i, [] as Stack[]]));
  const away = (a: number, b: number) => {
    const p = chests[a].place, q = chests[b].place;
    return p && q ? Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) : 0;
  };
  const groups = GROUPS.map((group) => ({ group, stacks: stacks.filter((s) => know.group(s.id) === group) })).filter((g) => g.stacks.length);
  // The largest first, while there is most to choose from.
  for (const { group, stacks: left } of groups.sort((a, b) => b.stacks.length - a.stacks.length)) {
    const mine: number[] = [];
    while (left.length) {
      const near = (i: number) => (mine.length ? Math.min(...mine.map((m) => away(i, m))) : 0);
      const score = (i: number) => {
        const size = contents[i].length, take = Math.min(size, left.length);
        return 2 * ((held.get(i)!.get(group) ?? 0) / size) + (chests[i].magic === FOR_CRAFTING.has(group) ? 1 : 0) + take / size + take / left.length - near(i) / 20;
      };
      const empty = chosen.filter((i) => !out.get(i)!.length);
      // Once every chest has something in it, the rest goes where there is room, by its own kind first.
      const from = empty.length ? empty : chosen.filter((i) => room(i) > 0);
      const rank = empty.length ? score : (i: number) => (mine.includes(i) ? 1000 : 0) + room(i) - near(i);
      const best = from.reduce((a, b) => (rank(b) > rank(a) ? b : a));
      if (!mine.includes(best)) mine.push(best);
      out.get(best)!.push(...left.splice(0, room(best)));
    }
  }
  return contents.map((slots, i) => (out.has(i) ? fill([...out.get(i)!].sort(order(know)), slots.length) : slots));
};

const put = (contents: readonly Slots[], changes: readonly [Spot, Stack | null][]): Slots[] =>
  contents.map((slots, chest) => {
    const mine = changes.filter(([spot]) => spot.chest === chest);
    return mine.length ? slots.map((stack, slot) => mine.findLast(([spot]) => spot.slot === slot)?.[1] ?? (mine.some(([spot]) => spot.slot === slot) ? null : stack)) : slots;
  });
export const at = (contents: readonly Slots[], { chest, slot }: Spot): Stack | null => {
  const stack = contents[chest]?.[slot] ?? null;
  return isFull(stack) ? stack : null;
};
export const setSlot = (contents: readonly Slots[], spot: Spot, stack: Stack | null) => put(contents, [[spot, stack]]);

/** Drops one slot on another: tops up a stack of the same, or swaps the two. */
export const move = (contents: readonly Slots[], from: Spot, to: Spot, know: Know): Slots[] | null => {
  const a = at(contents, from), b = at(contents, to);
  if (!a || (from.chest === to.chest && from.slot === to.slot)) return null;
  const most = know.stack(a.id);
  if (!b || !sameThing(a, b) || b.count >= most) return put(contents, [[from, b], [to, a]]);
  const moved = Math.min(a.count, most - b.count);
  return put(contents, [[from, a.count > moved ? { ...a, count: a.count - moved } : null], [to, { ...b, count: b.count + moved }]]);
};
/** Adds a stack to a chest: onto the same first, then in empty slots. Also what did not fit. */
export const add = (slots: Slots, stack: Stack, know: Know): { slots: Slots; left: number } => {
  const most = Math.max(1, know.stack(stack.id)), next = [...slots];
  let left = stack.count;
  for (const pass of ["same", "empty"] as const)
    for (let i = 0; i < next.length && left > 0; i++) {
      const there = next[i];
      if (pass === "same" ? !isFull(there) || !sameThing(there, stack) || there.count >= most : isFull(there)) continue;
      // A stack that is already over the limit goes over whole.
      const have = pass === "same" ? there!.count : 0, more = Math.min(left, pass === "empty" && stack.count > most ? left : most - have);
      next[i] = { ...stack, count: have + more };
      left -= more;
    }
  return { slots: next, left };
};
/** Sends a slot to another chest, as much of it as fits. */
export const send = (contents: readonly Slots[], from: Spot, chest: number, know: Know): Slots[] | null => {
  const stack = at(contents, from);
  if (!stack || chest === from.chest) return null;
  const { slots, left } = add(contents[chest], stack, know);
  if (left === stack.count) return null;
  return setSlot(contents.map((s, i) => (i === chest ? slots : s)), from, left ? { ...stack, count: left } : null);
};
/** Puts part of a stack in the first empty slot of its chest. */
export const split = (contents: readonly Slots[], from: Spot, count: number): Slots[] | null => {
  const stack = at(contents, from), slot = contents[from.chest].findIndex((s) => !isFull(s));
  if (!stack || slot < 0 || count < 1 || count >= stack.count) return null;
  return put(contents, [[from, { ...stack, count: stack.count - count }], [{ chest: from.chest, slot }, { ...stack, count }]]);
};
/** Brings every one of an item into one chest, as far as they fit. */
export const gather = (contents: readonly Slots[], id: number, chest: number, know: Know): Slots[] | null => {
  let now: Slots[] = [...contents], moved = false;
  contents.forEach((slots, from) =>
    slots.forEach((stack, slot) => {
      if (from === chest || !isFull(stack) || stack.id !== id) return;
      const next = send(now, { chest: from, slot }, chest, know);
      if (next) [now, moved] = [next, true];
    }),
  );
  return moved ? now : null;
};

/** How many more or fewer of each item there are than before. */
export const difference = (before: readonly Slots[], after: readonly Slots[]): { id: number; by: number }[] => {
  const sum = new Map<number, number>();
  const count = (all: readonly Slots[], sign: number) => all.forEach((slots) => slots.forEach((s) => isFull(s) && sum.set(s.id, (sum.get(s.id) ?? 0) + sign * s.count)));
  count(after, 1);
  count(before, -1);
  return [...sum].filter(([, by]) => by).map(([id, by]) => ({ id, by }));
};
export const plain = (id: number, count: number): Stack => ({ id, count, tail: PLAIN });
