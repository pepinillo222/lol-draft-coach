import { describe, expect, test } from "bun:test";
import { PartialBuildDataset } from "../models/build/BuildDataset";
import { Dataset } from "../models/dataset/Dataset";
import { EntityAnalysisResult } from "./entity-analysis";
import { RunesAnalysisResult } from "./rune-analysis";
import { recommendRunePage, recommendSummonerSpells } from "./recommended";

// Two paths: 100 (keystones 1, 2; rows 11-13, 21-23, 31-33) and
// 200 (keystone 3; rows 41-43, 51-53, 61-63).
const rune = (id: number, pathId: number, slot: number) => [
    id,
    { id, key: "", name: "", icon: "", pathId, slot, index: 0 },
];
const dataset = {
    runeData: Object.fromEntries([
        rune(1, 100, 0),
        rune(2, 100, 0),
        rune(3, 200, 0),
        ...[11, 12, 13].map((id) => rune(id, 100, 1)),
        ...[21, 22, 23].map((id) => rune(id, 100, 2)),
        ...[31, 32, 33].map((id) => rune(id, 100, 3)),
        ...[41, 42, 43].map((id) => rune(id, 200, 1)),
        ...[51, 52, 53].map((id) => rune(id, 200, 2)),
        ...[61, 62, 63].map((id) => rune(id, 200, 3)),
    ]),
    runePathData: { 100: {}, 200: {} },
} as unknown as Dataset;

const stats = (entries: [number, number][]) =>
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
        // Keystones 2 and 3 rate better but are played less than 5%.
        primary: stats([
            [1, 900],
            [2, 10],
            [3, 40],
            [11, 500],
            [12, 500],
            [21, 900],
            [31, 900],
        ]),
        secondary: stats([
            [41, 300],
            [51, 300],
            [61, 300],
        ]),
        shards: {
            offense: stats([[5008, 800]]),
            flex: stats([[5008, 800]]),
            defense: stats([
                [5011, 600],
                [5013, 400],
            ]),
        },
    },
    summonerSpells: stats([]),
} as unknown as PartialBuildDataset;

const analysis: RunesAnalysisResult = {
    primary: ratings([
        [1, 0.1],
        [2, 0.9],
        [3, 0.2],
        [11, 0.1],
        [12, 0.3],
        [21, 0],
        [31, 0],
    ]),
    secondary: ratings([
        [41, 0.3],
        [51, 0.1],
        [61, 0.2],
    ]),
    shards: {
        offense: ratings([[5008, 0]]),
        flex: ratings([[5008, 0]]),
        defense: ratings([
            [5011, 0],
            [5013, 0.1],
        ]),
    },
};

describe("recommendRunePage", () => {
    test("picks the best popular option in every row", () => {
        expect(recommendRunePage(dataset, partial, analysis)).toEqual({
            primaryStyleId: 100,
            subStyleId: 200,
            // 41 and 61 are the two best secondary rows, kept in row order.
            selectedPerkIds: [1, 12, 21, 31, 41, 61, 5008, 5008, 5013],
        });
    });

    test("returns undefined without keystone data", () => {
        const empty = {
            ...analysis,
            primary: {},
        };
        expect(recommendRunePage(dataset, partial, empty)).toBeUndefined();
    });
});

describe("recommendSummonerSpells", () => {
    test("ignores rare spell sets with a high rating", () => {
        const spellsPartial = {
            ...partial,
            summonerSpells: {
                "4_14": { wins: 0, games: 800 },
                "4_12": { wins: 0, games: 190 },
                "3_4": { wins: 0, games: 10 },
            },
        } as PartialBuildDataset;
        const spellsAnalysis = ratings([
            ["4_14", 0.1],
            ["4_12", 0.2],
            ["3_4", 1],
        ]);
        expect(recommendSummonerSpells(spellsPartial, spellsAnalysis)).toEqual([
            4, 12,
        ]);
    });
});
