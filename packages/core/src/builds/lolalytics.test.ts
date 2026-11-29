import { describe, expect, test } from "bun:test";
import { lolalyticsChampionSlug, parseLolalyticsBuildPage } from "./lolalytics";

// Builds a qwik/json page: every value is stored once in `objs` and
// objects and arrays reference other entries by base 36 index.
function qwikPage(root: unknown, extraObjs: unknown[] = []) {
    const objs: unknown[] = [...extraObjs];
    const add = (value: unknown): string => {
        let stored: unknown = value;
        if (Array.isArray(value)) {
            stored = value.map(add);
        } else if (value !== null && typeof value === "object") {
            stored = Object.fromEntries(
                Object.entries(value).map(([k, v]) => [k, add(v)]),
            );
        }
        objs.push(stored);
        return (objs.length - 1).toString(36);
    };
    add(root);
    return `<html><script type="qwik/json">${JSON.stringify({ objs })}</script></html>`;
}

const buildPage = {
    analysed: 1,
    avgWr: 51,
    header: { n: 1000, wr: 52 },
    runes: { stats: { "8005": [[60, 53, 600]] } },
    boots: [[3020, 55, 60, 500, 13]],
    startSet: [["1055_2003", 51, 30, 300]],
    item1: [[3100, 54, 50, 400, 11]],
    spells: [
        ["4_14", 53, 90, 900],
        [4, 50, 1, 10],
    ],
    skillOrder: [["QEW", 50, 90, 800]],
    skillEarly: [
        [
            [50, 90, 800],
            [40, 10, 100],
            [0, 0, 0],
            [0, 0, 0],
        ],
    ],
};

describe("parseLolalyticsBuildPage", () => {
    test("reads build stats and converts skills to games and wins", () => {
        const data = parseLolalyticsBuildPage(qwikPage(buildPage))!;

        expect(data.header).toEqual({ n: 1000, wr: 52 });
        expect(data.runes.stats["8005"]).toEqual([[60, 53, 600]]);
        expect(data.item1[0][0]).toBe(3100);
        expect(data.item2).toEqual([]);
        expect(data.spells).toEqual([
            ["4_14", 53, 90, 900],
            ["4", 50, 1, 10],
        ]);
        expect(data.skillOrder).toEqual([["QEW", 800, 400]]);
        expect(data.skillEarly[0][0]).toEqual([800, 400]);
        expect(data.skillEarly[0][1]).toEqual([100, 40]);
    });

    test("finds the build object in matchup pages without an enemy key", () => {
        const decoy = { analysed: 1, averageWr: 50, skillOrder: "x" };
        const data = parseLolalyticsBuildPage(qwikPage(buildPage, [decoy]));

        expect(data?.header.n).toBe(1000);
    });

    test("returns undefined for pages without build data", () => {
        expect(parseLolalyticsBuildPage("<html></html>")).toBeUndefined();
        expect(
            parseLolalyticsBuildPage(qwikPage({ analysed: 1 })),
        ).toBeUndefined();
    });
});

test("lolalyticsChampionSlug", () => {
    expect(lolalyticsChampionSlug("Katarina")).toBe("katarina");
    expect(lolalyticsChampionSlug("MonkeyKing")).toBe("wukong");
    expect(lolalyticsChampionSlug("DrMundo")).toBe("drmundo");
});
