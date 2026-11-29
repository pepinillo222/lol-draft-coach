import { expect, test } from "bun:test";
import { BuildOption } from "./build-options";
import { ItemSet, ItemSets, buildItemSet, withItemSet } from "./item-set";

const option: BuildOption = {
    kind: "situational",
    reasons: [],
    startingItems: [1055, 2003],
    boots: 3111,
    coreItems: [3083, 3075, 3065],
};

test("buildItemSet makes one block per part of the build", () => {
    const set = buildItemSet(option, "36", "Dr. Mundo", "uid-1");
    expect(set.title).toBe("DC: Dr. Mundo");
    expect(set.associatedChampions).toEqual([36]);
    expect(set.blocks.map((b) => b.items.map((i) => i.id))).toEqual([
        ["1055", "2003"],
        ["3111"],
        ["3083", "3075", "3065"],
    ]);
});

test("withItemSet replaces only Draft Coach's set for that champion", () => {
    const other = { title: "Porofessor - Fiora", uid: "p" } as ItemSet;
    const otherChampion = { title: "DC: Katarina", uid: "k" } as ItemSet;
    const old = { title: "DC: Dr. Mundo", uid: "old" } as ItemSet;
    const sets = {
        accountId: 1,
        timestamp: 2,
        itemSets: [other, old, otherChampion],
    } as ItemSets;

    const updated = withItemSet(
        sets,
        buildItemSet(option, "36", "Dr. Mundo", "new"),
    );

    expect(updated.accountId).toBe(1);
    expect(updated.itemSets.map((s) => s.uid)).toEqual(["p", "k", "new"]);
});
