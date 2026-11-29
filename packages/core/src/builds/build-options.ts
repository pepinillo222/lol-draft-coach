import { PartialBuildDataset } from "../models/build/BuildDataset";
import { Dataset } from "../models/dataset/Dataset";
import { Role } from "../models/Role";
import { BuildAnalysisResult } from "./analysis";
import {
    BEST_RATED,
    Candidate,
    MOST_PLAYED,
    PickStrategy,
    RecommendedRunePage,
    pick,
    recommendRunePage,
    recommendSummonerSpells,
    toCandidates,
} from "./recommended";

// Item facts from Data Dragon, by item id.
export type ItemInfo = {
    tags: string[];
    // Applies Grievous Wounds.
    antiheal: boolean;
};

// Data Dragon item description -> applies antiheal. Newer descriptions say
// "40% Wounds", older ones "Grievous Wounds".
export function isAntihealDescription(description: string) {
    return /\bWounds\b/i.test(description);
}

// Champions whose healing decides fights: worth buying antiheal against.
const HEAVY_HEALERS = new Set([
    "Aatrox",
    "Belveth",
    "Briar",
    "DrMundo",
    "Fiddlesticks",
    "Gwen",
    "Illaoi",
    "Ivern",
    "Kayn",
    "Maokai",
    "Milio",
    "Nami",
    "Nasus",
    "Olaf",
    "Samira",
    "Senna",
    "Seraphine",
    "Sona",
    "Soraka",
    "Swain",
    "Sylas",
    "Taric",
    "Trundle",
    "Udyr",
    "Viego",
    "Vladimir",
    "Volibear",
    "Warwick",
    "Yuumi",
    "Zac",
]);

// A damage type above this share of the enemy team's damage is worth
// building resistances against.
const DAMAGE_SHARE_THRESHOLD = 0.55;
// Situational and alternative builds may use items played by at least 1%.
const RARE_SHARE = 0.01;
const CORE_ITEMS = 3;

export type EnemyProfile = {
    champions: number;
    physicalShare: number;
    magicShare: number;
    healers: string[];
    tanks: string[];
    assassins: string[];
    // Tanks and supports: a rough count of crowd control, Data Dragon has
    // no better data.
    crowdControl: string[];
};

export function getEnemyProfile(
    dataset: Dataset,
    enemyComp: Map<Role, string>,
    championTags: Record<string, string[]>,
): EnemyProfile {
    let physical = 0;
    let magic = 0;
    let total = 0;
    const healers: string[] = [];
    const tanks: string[] = [];
    const assassins: string[] = [];
    const crowdControl: string[] = [];

    for (const [role, key] of enemyComp) {
        const champion = dataset.championData[key];
        if (!champion) continue;
        const damage = champion.statsByRole[role]?.damageProfile;
        if (damage) {
            physical += damage.physical;
            magic += damage.magic;
            total += damage.physical + damage.magic + damage.true;
        }
        if (HEAVY_HEALERS.has(champion.id)) healers.push(champion.name);
        const tags = championTags[key] ?? [];
        if (tags.includes("Tank")) tanks.push(champion.name);
        if (tags.includes("Assassin")) assassins.push(champion.name);
        if (tags.includes("Tank") || tags.includes("Support")) {
            crowdControl.push(champion.name);
        }
    }

    return {
        champions: enemyComp.size,
        physicalShare: total > 0 ? physical / total : 0,
        magicShare: total > 0 ? magic / total : 0,
        healers,
        tanks,
        assassins,
        crowdControl,
    };
}

export type BuildOptionKind =
    | "popular"
    | "best"
    | "situational"
    | "alternative";

export type BuildOption = {
    kind: BuildOptionKind;
    // Why the situational build differs, in Spanish for the UI.
    reasons: string[];
    runes?: RecommendedRunePage;
    spells?: [number, number];
    startingItems: number[];
    boots?: number;
    coreItems: number[];
};

type Counter = {
    applies: boolean;
    matches: (info: ItemInfo) => boolean;
    reason: string;
    // Boots that answer it (Mercury's Treads, Plated Steelcaps), lower first:
    // the dominant damage type decides boots before crowd control.
    bootsPriority?: number;
};

// In priority order: the first ones get an item slot first.
function getCounters(profile: EnemyProfile): Counter[] {
    const counters: Counter[] = [
        {
            applies: profile.healers.length > 0,
            matches: (i) => i.antiheal,
            reason: `Antiheal contra ${profile.healers.join(", ")}.`,
        },
        {
            // Zhonya's Hourglass, Guardian Angel, Death's Dance...
            applies: profile.assassins.length >= 2,
            matches: (i) => i.tags.includes("Armor"),
            reason: `Defensa contra asesinos: ${profile.assassins.join(", ")}.`,
        },
        {
            applies: profile.crowdControl.length >= 3,
            matches: (i) => i.tags.includes("Tenacity"),
            reason: `Tenacidad: mucho control (${profile.crowdControl.join(", ")}).`,
            bootsPriority: 2,
        },
        {
            applies: profile.magicShare >= DAMAGE_SHARE_THRESHOLD,
            matches: (i) =>
                i.tags.includes("SpellBlock") || i.tags.includes("MagicResist"),
            reason: `Resistencia mágica: el ${Math.round(profile.magicShare * 100)}% del daño rival es mágico.`,
            bootsPriority: 1,
        },
        {
            applies: profile.physicalShare >= DAMAGE_SHARE_THRESHOLD,
            matches: (i) => i.tags.includes("Armor"),
            reason: `Armadura: el ${Math.round(profile.physicalShare * 100)}% del daño rival es físico.`,
            bootsPriority: 1,
        },
        {
            applies: profile.tanks.length >= 2,
            matches: (i) =>
                i.tags.includes("ArmorPenetration") ||
                i.tags.includes("MagicPenetration"),
            reason: `Penetración contra tanques: ${profile.tanks.join(", ")}.`,
        },
    ];
    return counters.filter((c) => c.applies);
}

type ItemPicker = (
    candidates: Candidate[],
    totalGames: number,
    slotIndex: number,
) => Candidate | undefined;

// The kind of damage an item builds into. Undefined for tank and utility
// items and for hybrid items like Nashor's Tooth, which fit any build.
type DamageStyle = "ap" | "ad" | undefined;

export function itemDamageStyle(info: ItemInfo | undefined): DamageStyle {
    if (!info) return undefined;
    const has = (tag: string) => info.tags.includes(tag);
    // Decide by the damage stat first: Terminus (AD with magic
    // penetration) is AD and Nashor's Tooth (AP with attack speed) is AP.
    const ap = has("SpellDamage");
    const ad = has("Damage") || has("CriticalStrike");
    if (ap && ad) return undefined;
    if (ap) return "ap";
    if (ad) return "ad";
    // No damage stat, like boots: Sorcerer's Shoes or Berserker's Greaves.
    if (has("MagicPenetration")) return "ap";
    if (has("ArmorPenetration") || has("AttackSpeed")) return "ad";
    return undefined;
}

// Items that do not mix AP and AD: champions like Katarina can go either
// way, but one build should not.
function fitsStyle(info: ItemInfo | undefined, style: DamageStyle) {
    const itemStyle = itemDamageStyle(info);
    return !style || !itemStyle || itemStyle === style;
}

function chooseItems(
    partial: PartialBuildDataset,
    analysis: BuildAnalysisResult,
    itemInfo: Record<string, ItemInfo>,
    pickItem: ItemPicker,
) {
    const total = partial.games;
    const isBoots = (id: number) => itemInfo[id]?.tags.includes("Boots");

    // Starting sets are keyed like "1055_2003": pick by index.
    const setKeys = Object.keys(analysis.items.startingSets).filter(
        (k) => partial.items.startingSets[k],
    );
    const startIndex = pickItem(
        setKeys.map((key, i) => ({
            id: i,
            games: partial.items.startingSets[key].games,
            rating: analysis.items.startingSets[key].totalRating,
        })),
        total,
        -1,
    );
    const startingItems =
        startIndex !== undefined
            ? setKeys[startIndex.id].split("_").map(Number)
            : [];

    // The first item decides whether the rest of the build is AP or AD.
    const coreItems: number[] = [];
    let style: DamageStyle;
    for (let order = 0; order < CORE_ITEMS; order++) {
        const stats = partial.items.statsByOrder[order] ?? {};
        const ratings = analysis.items.statsByOrder[order] ?? {};
        const candidates = toCandidates(
            Object.keys(ratings),
            stats,
            ratings,
        ).filter(
            (c) =>
                !isBoots(c.id) &&
                !coreItems.includes(c.id) &&
                fitsStyle(itemInfo[c.id], style),
        );
        const item = pickItem(candidates, total, order);
        if (!item) continue;
        coreItems.push(item.id);
        style ??= itemDamageStyle(itemInfo[item.id]);
    }

    const boots = pickItem(
        toCandidates(
            Object.keys(analysis.items.boots),
            partial.items.boots,
            analysis.items.boots,
        ).filter((c) => fitsStyle(itemInfo[c.id], style)),
        total,
        -2,
    )?.id;

    return { startingItems, boots, coreItems };
}

const strategyPicker =
    (strategy: PickStrategy): ItemPicker =>
    (candidates, total) =>
        pick(candidates, total, strategy);

export function getBuildOptions(
    dataset: Dataset,
    partial: PartialBuildDataset,
    analysis: BuildAnalysisResult,
    itemInfo: Record<string, ItemInfo>,
    enemyProfile: EnemyProfile,
): BuildOption[] {
    const RARE: PickStrategy = { by: "rating", minShare: RARE_SHARE };

    const option = (
        kind: BuildOptionKind,
        strategy: PickStrategy,
        pickItem: ItemPicker,
        reasons: string[] = [],
    ): BuildOption => ({
        kind,
        reasons,
        runes: recommendRunePage(dataset, partial, analysis.runes, strategy),
        spells: recommendSummonerSpells(
            partial,
            analysis.summonerSpells,
            strategy,
        ),
        ...chooseItems(partial, analysis, itemInfo, pickItem),
    });

    const popular = option("popular", MOST_PLAYED, strategyPicker(MOST_PLAYED));
    const best = option("best", BEST_RATED, strategyPicker(BEST_RATED));

    const situational = situationalBuild(
        best,
        partial,
        analysis,
        itemInfo,
        enemyProfile,
    );

    // Alternative: different core items from the best build, chosen among
    // less played options with good results.
    const alternativePicker: ItemPicker = (candidates, total, slot) => {
        const avoid =
            slot === -1
                ? undefined
                : slot === -2
                  ? best.boots
                  : best.coreItems[slot];
        const others = candidates.filter((c) => c.id !== avoid);
        return pick(others.length > 0 ? others : candidates, total, RARE);
    };
    const alternative = option("alternative", RARE, alternativePicker);

    return [popular, best, situational, alternative];
}

// Like Itero: keep the best build's first item, then give one slot to each
// need of the enemy team (antiheal, resistances, penetration) with the best
// rated item that answers it, and fill the rest with the best build.
function situationalBuild(
    best: BuildOption,
    partial: PartialBuildDataset,
    analysis: BuildAnalysisResult,
    itemInfo: Record<string, ItemInfo>,
    enemyProfile: EnemyProfile,
): BuildOption {
    const total = partial.games;
    const counters = getCounters(enemyProfile);
    const reasons: string[] = [];

    // Best rating of each item in any of the 5 item slots it is bought in
    // by at least 1% of players.
    const itemRatings = new Map<number, number>();
    partial.items.statsByOrder.forEach((stats, order) => {
        const ratings = analysis.items.statsByOrder[order] ?? {};
        for (const c of toCandidates(Object.keys(ratings), stats, ratings)) {
            if (c.games / total < RARE_SHARE) continue;
            if (itemInfo[c.id]?.tags.includes("Boots")) continue;
            itemRatings.set(
                c.id,
                Math.max(itemRatings.get(c.id) ?? -Infinity, c.rating),
            );
        }
    });
    const coreItems = best.coreItems.slice(0, 1);
    const style = itemDamageStyle(itemInfo[coreItems[0]]);
    const bestMatching = (counter: Counter, exclude: number[]) =>
        [...itemRatings.entries()]
            .filter(
                ([id]) =>
                    !exclude.includes(id) &&
                    itemInfo[id] &&
                    counter.matches(itemInfo[id]) &&
                    fitsStyle(itemInfo[id], style),
            )
            .sort((a, b) => b[1] - a[1])[0]?.[0];

    for (const counter of counters) {
        if (coreItems.length >= CORE_ITEMS) break;
        // Already answered by an item in the build.
        if (
            coreItems.some(
                (id) => itemInfo[id] && counter.matches(itemInfo[id]),
            )
        ) {
            reasons.push(counter.reason);
            continue;
        }
        const item = bestMatching(counter, coreItems);
        if (item === undefined) continue;
        coreItems.push(item);
        reasons.push(counter.reason);
    }
    for (const id of best.coreItems) {
        if (coreItems.length >= CORE_ITEMS) break;
        if (!coreItems.includes(id)) coreItems.push(id);
    }

    // Boots: the best rated pair that answers a damage counter, if any.
    let boots = best.boots;
    const bootCandidates = toCandidates(
        Object.keys(analysis.items.boots),
        partial.items.boots,
        analysis.items.boots,
    ).filter(
        (c) =>
            c.games / total >= RARE_SHARE && fitsStyle(itemInfo[c.id], style),
    );
    const bootCounters = counters
        .filter((c) => c.bootsPriority !== undefined)
        .sort((a, b) => a.bootsPriority! - b.bootsPriority!);
    for (const counter of bootCounters) {
        const match = bootCandidates
            .filter((c) => itemInfo[c.id] && counter.matches(itemInfo[c.id]))
            .sort((a, b) => b.rating - a.rating)[0];
        if (match) {
            boots = match.id;
            if (!reasons.includes(counter.reason)) reasons.push(counter.reason);
            break;
        }
    }

    if (reasons.length === 0) {
        reasons.push(
            enemyProfile.champions === 0
                ? "Elige campeones rivales para adaptar la build."
                : "Nada del equipo rival pide cambiar la build.",
        );
    }

    return { ...best, kind: "situational", coreItems, boots, reasons };
}
