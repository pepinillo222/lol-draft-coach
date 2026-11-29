import { PartialBuildDataset } from "../models/build/BuildDataset";
import { Dataset } from "../models/dataset/Dataset";
import { EntityAnalysisResult } from "./entity-analysis";
import { RunesAnalysisResult } from "./rune-analysis";

// Options picked by fewer players than this share are only used when
// nothing else has data: their winrate is too noisy to trust.
export const MIN_PICK_SHARE = 0.05;

// In the order the League client expects in selectedPerkIds.
export type RecommendedRunePage = {
    primaryStyleId: number;
    subStyleId: number;
    // keystone, 3 primary runes, 2 secondary runes, offense, flex and defense shards
    selectedPerkIds: number[];
};

type Candidate = { id: number; games: number; rating: number };

// Best rated option among the popular ones, or the most played one.
function pickBest(candidates: Candidate[], totalGames: number) {
    if (candidates.length === 0) return undefined;
    const popular = candidates.filter(
        (c) => c.games / totalGames >= MIN_PICK_SHARE,
    );
    if (popular.length === 0) {
        return [...candidates].sort((a, b) => b.games - a.games)[0];
    }
    return [...popular].sort((a, b) => b.rating - a.rating)[0];
}

function candidates(
    ids: number[],
    stats: Record<number, { games: number }>,
    analysis: Record<string, EntityAnalysisResult>,
) {
    return ids
        .filter((id) => stats[id] && analysis[id])
        .map((id) => ({
            id,
            games: stats[id].games,
            rating: analysis[id].totalRating,
        }));
}

export function recommendRunePage(
    dataset: Dataset,
    partialBuildDataset: PartialBuildDataset,
    analysis: RunesAnalysisResult,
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

    const keystone = pickBest(
        candidates(runeIds(undefined, 0), runes.primary, analysis.primary),
        total,
    );
    if (!keystone) return undefined;
    const primaryPathId = dataset.runeData[keystone.id].pathId;

    const primaryRunes = [1, 2, 3].map((slot) =>
        pickBest(
            candidates(
                runeIds(primaryPathId, slot),
                runes.primary,
                analysis.primary,
            ),
            total,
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
                    pickBest(
                        candidates(
                            runeIds(pathId, slot),
                            runes.secondary,
                            analysis.secondary,
                        ),
                        total,
                    ),
                )
                .filter((r) => r !== undefined)
                .sort((a, b) => b.rating - a.rating)
                .slice(0, 2);
            const popular = rows.every(
                (r) => r.games / total >= MIN_PICK_SHARE,
            );
            const games = rows.reduce((sum, r) => sum + r.games, 0);
            const rating = rows.reduce((sum, r) => sum + r.rating, 0);
            return { pathId, rows, popular, games, rating };
        })
        .filter((o) => o.rows.length === 2);
    const popularSecondary = secondaryOptions.filter((o) => o.popular);
    const secondary =
        popularSecondary.length > 0
            ? popularSecondary.sort((a, b) => b.rating - a.rating)[0]
            : secondaryOptions.sort((a, b) => b.games - a.games)[0];
    if (!secondary) return undefined;

    const shard = (type: "offense" | "flex" | "defense") =>
        pickBest(
            candidates(
                Object.keys(runes.shards[type]).map(Number),
                runes.shards[type],
                analysis.shards[type],
            ),
            total,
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
) {
    const sets = Object.keys(analysis).filter(
        (key) => partialBuildDataset.summonerSpells[key],
    );
    const best = pickBest(
        sets.map((key, i) => ({
            id: i,
            games: partialBuildDataset.summonerSpells[key].games,
            rating: analysis[key].totalRating,
        })),
        partialBuildDataset.games,
    );
    if (!best) return undefined;

    const spells = sets[best.id].split("_").map(Number);
    if (spells.length !== 2) return undefined;
    return spells as [number, number];
}
