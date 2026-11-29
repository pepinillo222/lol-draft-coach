import type { LolalyticsRole } from "../../../../apps/dataset/src/lolalytics/roles";

// Fetches a lolalytics page and returns its HTML, or null when it does not exist.
// The desktop app passes a fetcher that goes through the Rust backend (CORS).
export type LolalyticsFetcher = (
    path: string,
    query: Record<string, string>,
) => Promise<string | null>;

// [winrate, pickrate, games, ...]
type StatRow = [number, number, number, ...number[]];
// [id, winrate, pickrate, games, ...]
type ItemRow = [number, number, number, number, ...number[]];
// ["1055_2003", winrate, pickrate, games], or a single item id
type SetRow = [string | number, number, number, number];
// ["4_14", winrate, pickrate, games]
type SpellRow = [string, number, number, number];

// The subset of a lolalytics build page that the build analysis uses.
// Skill stats are converted to games and wins.
export type LolalyticsBuildData = {
    header: { n: number; wr: number };
    runes: { stats: Record<string, StatRow[]> };
    boots: ItemRow[];
    startSet: SetRow[];
    item1: ItemRow[];
    item2: ItemRow[];
    item3: ItemRow[];
    item4: ItemRow[];
    item5: ItemRow[];
    spells: SpellRow[];
    // [order, games, wins]
    skillOrder: [string, number, number][];
    // Per level, per skill (Q, W, E, R): [games, wins]
    skillEarly: [number, number][][];
};

type RawBuildData = Partial<{
    header: { n: number; wr: number };
    runes: { stats: Record<string, StatRow[]> };
    boots: ItemRow[];
    startSet: SetRow[];
    item1: ItemRow[];
    item2: ItemRow[];
    item3: ItemRow[];
    item4: ItemRow[];
    item5: ItemRow[];
    spells: SetRow[];
    // [order, winrate, pickrate, games]
    skillOrder: [string, number, number, number][];
    // Per level, per skill: [winrate, pickrate, games]
    skillEarly: [number, number, number][][];
}>;

// Qwik serializes the page state as a flat list of objects that reference
// each other by base 36 index.
function resolve(objs: unknown[], id: string): unknown {
    const obj = objs[parseInt(id, 36)];
    if (Array.isArray(obj)) {
        return obj.map((value) => resolve(objs, value as string));
    }
    if (obj !== null && typeof obj === "object") {
        return Object.fromEntries(
            Object.entries(obj).map(([key, value]) => [
                key,
                resolve(objs, value as string),
            ]),
        );
    }
    return obj;
}

export function parseLolalyticsBuildPage(html: string) {
    const match = html.match(
        /<script\s+type=["']qwik\/json["'][^>]*>([\s\S]*?)<\/script>/i,
    );
    if (!match) return undefined;

    const objs = (JSON.parse(match[1]) as { objs: unknown[] }).objs;
    // Champion pages and matchup (vs) pages both have one object with the
    // build stats. Only champion pages have the "enemy" key, so don't rely on it.
    const index = objs.findIndex(
        (obj) =>
            obj !== null &&
            typeof obj === "object" &&
            !Array.isArray(obj) &&
            "analysed" in obj &&
            "header" in obj &&
            "runes" in obj,
    );
    if (index === -1) return undefined;

    const raw = resolve(objs, index.toString(36)) as RawBuildData;
    if (!raw.header || !raw.runes) return undefined;

    const toWins = (games: number, winrate: number) =>
        Math.round((games * winrate) / 100);

    const data: LolalyticsBuildData = {
        header: { n: raw.header.n, wr: raw.header.wr },
        runes: { stats: raw.runes.stats ?? {} },
        boots: raw.boots ?? [],
        startSet: raw.startSet ?? [],
        item1: raw.item1 ?? [],
        item2: raw.item2 ?? [],
        item3: raw.item3 ?? [],
        item4: raw.item4 ?? [],
        item5: raw.item5 ?? [],
        // Lolalytics stores single-spell sets as numbers, normalize to strings.
        spells: (raw.spells ?? []).map(
            ([ids, ...stats]) => [String(ids), ...stats] as SpellRow,
        ),
        skillOrder: (raw.skillOrder ?? []).map(
            ([order, winrate, , games]) =>
                [order, games, toWins(games, winrate)] as [
                    string,
                    number,
                    number,
                ],
        ),
        skillEarly: (raw.skillEarly ?? []).map((level) =>
            level.map(
                ([winrate, , games]) =>
                    [games, toWins(games, winrate)] as [number, number],
            ),
        ),
    };

    return data;
}

// Lolalytics URL slug from the Riot champion id (e.g. "MonkeyKing").
export function lolalyticsChampionSlug(riotChampionId: string) {
    const slug = riotChampionId.toLowerCase();
    return slug === "monkeyking" ? "wukong" : slug;
}

// `period` is "current" for the current patch, or a number of days ("30").
// Lolalytics names patches differently from Riot's display version (26.23),
// so the current patch is requested by leaving the patch out.
export async function getLolalyticsBuild(
    fetcher: LolalyticsFetcher,
    period: "current" | `${number}`,
    championSlug: string,
    role: LolalyticsRole,
    matchup?: { slug: string; role: LolalyticsRole },
) {
    // "region=all" makes matchup pages return 404, and "all" is the default.
    const query: Record<string, string> = {
        tier: "emerald_plus",
        lane: role,
    };
    if (period !== "current") {
        query.patch = period;
    }
    let path = `lol/${championSlug}/build/`;
    if (matchup) {
        path = `lol/${championSlug}/vs/${matchup.slug}/build/`;
        query.vslane = matchup.role;
    }

    const html = await fetcher(path, query);
    if (!html) return undefined;

    return parseLolalyticsBuildPage(html);
}
