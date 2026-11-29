import { describe, expect, test } from "bun:test";
import { PartialBuildDataset } from "../models/build/BuildDataset";
import { Dataset } from "../models/dataset/Dataset";
import { Role } from "../models/Role";
import { BuildAnalysisResult } from "./analysis";
import { EntityAnalysisResult } from "./entity-analysis";
import {
    getBuildOptions,
    getEnemyProfile,
    isAntihealDescription,
    itemDamageStyle,
    ItemInfo,
} from "./build-options";

const champion = (
    key: string,
    id: string,
    damage: { physical: number; magic: number },
) => [
    key,
    {
        key,
        id,
        name: id,
        statsByRole: {
            [Role.Top]: { damageProfile: { ...damage, true: 0 } },
        },
    },
];
const dataset = {
    championData: Object.fromEntries([
        champion("1", "Gwen", { physical: 10, magic: 90 }),
        champion("2", "Garen", { physical: 90, magic: 10 }),
    ]),
    runeData: {},
    runePathData: {},
} as unknown as Dataset;

describe("getEnemyProfile", () => {
    test("adds up damage and finds healers and tanks", () => {
        const profile = getEnemyProfile(dataset, new Map([[Role.Top, "1"]]), {
            "1": ["Fighter"],
        });
        expect(profile.magicShare).toBeCloseTo(0.9);
        expect(profile.healers).toEqual(["Gwen"]);
        expect(profile.tanks).toEqual([]);
    });
});

test("isAntihealDescription", () => {
    expect(isAntihealDescription("apply 40% <keyword>Wounds</keyword>")).toBe(
        true,
    );
    expect(isAntihealDescription("Grievous Wounds")).toBe(true);
    expect(isAntihealDescription("Gain Armor")).toBe(false);
});

// Items: 100 and 101 generic, 200 magic resist, 300 antiheal, 400/401 boots.
const itemInfo: Record<string, ItemInfo> = {
    100: { tags: ["Health"], antiheal: false },
    101: { tags: ["Damage"], antiheal: false },
    102: { tags: ["Health"], antiheal: false },
    200: { tags: ["SpellBlock"], antiheal: false },
    300: { tags: ["Armor"], antiheal: true },
    400: { tags: ["Boots"], antiheal: false },
    401: { tags: ["Boots", "SpellBlock"], antiheal: false },
};
const stats = (entries: [number | string, number][]) =>
    Object.fromEntries(entries.map(([id, games]) => [id, { wins: 0, games }]));
const ratings = (entries: [number | string, number][]) =>
    Object.fromEntries(
        entries.map(([id, totalRating]) => [
            id,
            { totalRating } as EntityAnalysisResult,
        ]),
    );
const partial = {
    games: 1000,
    runes: {
        primary: {},
        secondary: {},
        shards: { offense: {}, flex: {}, defense: {} },
    },
    summonerSpells: {},
    items: {
        startingSets: stats([["1055_2003", 900]]),
        boots: stats([
            [400, 800],
            [401, 100],
        ]),
        statsByOrder: [
            stats([[100, 900]]),
            stats([
                [101, 800],
                [200, 50],
            ]),
            stats([
                [102, 700],
                [300, 30],
            ]),
        ],
        sets: {},
    },
} as unknown as PartialBuildDataset;
const analysis = {
    runes: {
        primary: {},
        secondary: {},
        shards: { offense: {}, flex: {}, defense: {} },
    },
    summonerSpells: {},
    items: {
        startingSets: ratings([["1055_2003", 0]]),
        boots: ratings([
            [400, 30],
            [401, 0],
        ]),
        statsByOrder: [
            ratings([[100, 10]]),
            ratings([
                [101, 50],
                [200, 5],
            ]),
            ratings([
                [102, 40],
                [300, 0],
            ]),
        ],
        sets: {},
    },
} as unknown as BuildAnalysisResult;

describe("getBuildOptions", () => {
    test("situational build answers healing and magic damage", () => {
        const profile = getEnemyProfile(
            dataset,
            new Map([[Role.Top, "1"]]),
            {},
        );
        const options = getBuildOptions(
            dataset,
            partial,
            analysis,
            itemInfo,
            profile,
        );
        const best = options.find((o) => o.kind === "best")!;
        const situational = options.find((o) => o.kind === "situational")!;

        expect(best.coreItems).toEqual([100, 101, 102]);
        expect(best.boots).toBe(400);
        // First item kept, then antiheal, then magic resist.
        expect(situational.coreItems).toEqual([100, 300, 200]);
        expect(situational.boots).toBe(401);
        expect(situational.reasons).toHaveLength(2);
    });

    test("alternative build avoids the best build's items", () => {
        const profile = getEnemyProfile(dataset, new Map(), {});
        const options = getBuildOptions(
            dataset,
            partial,
            analysis,
            itemInfo,
            profile,
        );
        const alternative = options.find((o) => o.kind === "alternative")!;
        expect(alternative.coreItems).toEqual([100, 200, 300]);
        expect(alternative.boots).toBe(401);
    });
});

test("itemDamageStyle decides AP or AD by the damage stat first", () => {
    const style = (...tags: string[]) =>
        itemDamageStyle({ tags, antiheal: false });
    // Lich Bane, Terminus, Nashor's Tooth, Hextech Gunblade
    expect(style("SpellDamage", "OnHit")).toBe("ap");
    expect(style("Damage", "AttackSpeed", "MagicPenetration")).toBe("ad");
    expect(style("AttackSpeed", "SpellDamage")).toBe("ap");
    expect(style("Damage", "SpellDamage")).toBeUndefined();
    // Sorcerer's Shoes, Berserker's Greaves, Mercury's Treads
    expect(style("Boots", "MagicPenetration")).toBe("ap");
    expect(style("Boots", "AttackSpeed")).toBe("ad");
    expect(style("Boots", "SpellBlock", "Tenacity")).toBeUndefined();
});
