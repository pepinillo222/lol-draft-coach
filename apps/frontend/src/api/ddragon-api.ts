import {
    ItemInfo,
    isAntihealDescription,
} from "@draftgap/core/src/builds/build-options";

type DdragonItem = { name: string; tags: string[]; description: string };
type DdragonChampion = { key: string; tags: string[] };

// Item tags and champion classes from Data Dragon, which the draft dataset
// does not include.
export async function fetchDdragonBuildData(version: string) {
    const base = `https://ddragon.leagueoflegends.com/cdn/${version}/data/en_US`;
    const [items, champions] = await Promise.all([
        fetch(`${base}/item.json`).then(
            (r) => r.json() as Promise<{ data: Record<string, DdragonItem> }>,
        ),
        fetch(`${base}/champion.json`).then(
            (r) =>
                r.json() as Promise<{ data: Record<string, DdragonChampion> }>,
        ),
    ]);

    const itemInfo: Record<string, ItemInfo> = {};
    const itemNames: Record<string, string> = {};
    for (const [id, item] of Object.entries(items.data)) {
        itemInfo[id] = {
            tags: item.tags,
            antiheal: isAntihealDescription(item.description),
        };
        itemNames[id] = item.name;
    }

    // By champion key, like the dataset.
    const championTags: Record<string, string[]> = {};
    for (const champion of Object.values(champions.data)) {
        championTags[champion.key] = champion.tags;
    }

    return { itemInfo, itemNames, championTags };
}
