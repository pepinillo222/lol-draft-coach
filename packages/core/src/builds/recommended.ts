import { PartialBuildDataset } from "../models/build/BuildDataset";
import { Dataset } from "../models/dataset/Dataset";
import { EntityAnalysisResult } from "./entity-analysis";
import { RunesAnalysisResult } from "./rune-analysis";

// Options picked by fewer players than this share are only used when
// nothing else has data: their winrate is too noisy to trust.
export const MIN_PICK_SHARE = 0.05;

// How to choose between options:
// - "rating": best rated among those played by at least `minShare` of players
//   (the rating already includes the matchups of the current draft).
// - "games": the most played one.
export type PickStrategy = { by: "rating" | "games"; minShare: number };

export const BEST_RATED: PickStrategy = {
    by: "rating",
    minShare: MIN_PICK_SHARE,
};
export const MOST_PLAYED: PickStrategy = { by: "games", minShare: 0 };

// In the order the League client expects in selectedPerkIds.
export type RecommendedRunePage = {
    primaryStyleId: number;
    subStyleId: number;
    // keystone, 3 primary runes, 2 secondary runes, offense, flex and defense shards
    selectedPerkIds: number[];
};

export type Candidate = { id: number; games: number; rating: number };

const share = (c: Candidate, totalGames: number) => c.games / totalGames;

// Pick with the strategy, falling back to the most played option when
// nothing is played often enough.
export function pick(
    candidates: Candidate[],
    totalGames: number,
    strategy: PickStrategy = BEST_RATED,
) {
    if (candidates.length === 0) return undefined;
    const mostPlayed = [...candidates].sort((a, b) => b.games - a.games)[0];
    if (strategy.by === "games") return mostPlayed;

    const eligible = candidates.filter(
        (c) => share(c, totalGames) >= strategy.minShare,
    );
    if (eligible.length === 0) return mostPlayed;
    return [...eligible].sort((a, b) => b.rating - a.rating)[0];
}

export function toCandidates(
    ids: (number | string)[],
    stats: Record<string, { games: number }>,
    analysis: Record<string, EntityAnalysisResult>,
) {
    return ids
        .filter((id) => stats[id] && analysis[id])
        .map((id) => ({
            id: Number(id),
            games: stats[id].games,
            rating: Number.isFinite(analysis[id].totalRating)
                ? analysis[id].totalRating
                : 0,
        }));
}

export function recommendRunePage(
    dataset: Dataset,
    partialBuildDataset: PartialBuildDataset,
    analysis: RunesAnalysisResult,
    strategy: PickStrategy = BEST_RATED,
): RecommendedRunePage | undefined {
    const total = partialBuildDataset.games;
    const { runes } = partialBuildDataset;
    const allRunes = Object.values(dataset.runeData);
    const runeIds = (pathId: number | undefined, slot: number) =>
        allRunes
            .filter(
                (r) =>
                    r.slot === slot &&
                    (pathId === undefined || r.pathId === pathId),
            )
            .map((r) => r.id);

    const keystone = pick(
        toCandidates(runeIds(undefined, 0), runes.primary, analysis.primary),
        total,
        strategy,
    );
    if (!keystone) return undefined;
    const primaryPathId = dataset.runeData[keystone.id].pathId;

    const primaryRunes = [1, 2, 3].map((slot) =>
        pick(
            toCandidates(
                runeIds(primaryPathId, slot),
                runes.primary,
                analysis.primary,
            ),
            total,
            strategy,
        ),
    );
    if (primaryRunes.some((r) => !r)) return undefined;

    // Secondary: the two best rows of the best other path.
    const secondaryOptions = Object.keys(dataset.runePathData)
        .map(Number)
        .filter((pathId) => pathId !== primaryPathId)
        .map((pathId) => {
            const rows = [1, 2, 3]
                .map((slot) =>
                    pick(
                        toCandidates(
                            runeIds(pathId, slot),
                            runes.secondary,
                            analysis.secondary,
                        ),
                        total,
                        strategy,
                    ),
                )
                .filter((r) => r !== undefined)
                .sort((a, b) =>
                    strategy.by === "games"
                        ? b.games - a.games
                        : b.rating - a.rating,
                )
                .slice(0, 2);
            const eligible = rows.every(
                (r) => share(r, total) >= strategy.minShare,
            );
            const games = rows.reduce((sum, r) => sum + r.games, 0);
            const rating = rows.reduce((sum, r) => sum + r.rating, 0);
            return { pathId, rows, eligible, games, rating };
        })
        .filter((o) => o.rows.length === 2);
    const eligibleSecondary = secondaryOptions.filter((o) => o.eligible);
    const secondary =
        strategy.by === "rating" && eligibleSecondary.length > 0
            ? eligibleSecondary.sort((a, b) => b.rating - a.rating)[0]
            : secondaryOptions.sort((a, b) => b.games - a.games)[0];
    if (!secondary) return undefined;

    const shard = (type: "offense" | "flex" | "defense") =>
        pick(
            toCandidates(
                Object.keys(runes.shards[type]),
                runes.shards[type],
                analysis.shards[type],
            ),
            total,
            strategy,
        );
    const shards = [shard("offense"), shard("flex"), shard("defense")];
    if (shards.some((s) => !s)) return undefined;

    // Keep secondary runes in row order, like the client shows them.
    const secondaryRunes = [...secondary.rows].sort(
        (a, b) => dataset.runeData[a.id].slot - dataset.runeData[b.id].slot,
    );

    return {
        primaryStyleId: primaryPathId,
        subStyleId: secondary.pathId,
        selectedPerkIds: [
            keystone.id,
            ...primaryRunes.map((r) => r!.id),
            ...secondaryRunes.map((r) => r.id),
            ...shards.map((s) => s!.id),
        ],
    };
}

// Best summoner spell pair, e.g. [4, 14] for Flash + Ignite.
export function recommendSummonerSpells(
    partialBuildDataset: PartialBuildDataset,
    analysis: Record<string, EntityAnalysisResult>,
    strategy: PickStrategy = BEST_RATED,
) {
    const sets = Object.keys(analysis).filter(
        (key) => partialBuildDataset.summonerSpells[key],
    );
    const best = pick(
        sets.map((key, i) => ({
            id: i,
            games: partialBuildDataset.summonerSpells[key].games,
            rating: analysis[key].totalRating,
        })),
        partialBuildDataset.games,
        strategy,
    );
    if (!best) return undefined;

    const spells = sets[best.id].split("_").map(Number);
    if (spells.length !== 2) return undefined;
    return spells as [number, number];
}
