import { BuildOption } from "./build-options";

// Item sets in the League client format (lol-item-sets/v1). Only the fields
// Draft Coach writes are typed; other tools' sets are kept as they are.
export type ItemSetBlock = {
    type: string;
    items: { id: string; count: number }[];
};

export type ItemSet = {
    uid: string;
    title: string;
    type: string;
    map: string;
    mode: string;
    associatedChampions: number[];
    associatedMaps: number[];
    blocks: ItemSetBlock[];
    preferredItemSlots: unknown[];
    sortrank: number;
    startedFrom: string;
    [key: string]: unknown;
};

export type ItemSets = {
    accountId: number;
    itemSets: ItemSet[];
    timestamp: number;
    [key: string]: unknown;
};

const SUMMONERS_RIFT = 11;

const block = (type: string, ids: number[]): ItemSetBlock => ({
    type,
    items: ids.map((id) => ({ id: String(id), count: 1 })),
});

// One set per champion, named like the rune page: "DC: Katarina".
export function itemSetTitle(championName: string) {
    return `DC: ${championName}`;
}

export function buildItemSet(
    option: BuildOption,
    championKey: string,
    championName: string,
    uid: string,
): ItemSet {
    const blocks = [
        block("Inicio", option.startingItems),
        block("Botas", option.boots ? [option.boots] : []),
        block("Objetos principales (en orden)", option.coreItems),
    ].filter((b) => b.items.length > 0);

    return {
        uid,
        title: itemSetTitle(championName),
        type: "custom",
        map: "SR",
        mode: "any",
        associatedChampions: [Number(championKey)],
        associatedMaps: [SUMMONERS_RIFT],
        blocks,
        preferredItemSlots: [],
        sortrank: 0,
        startedFrom: "blank",
    };
}

// Replace Draft Coach's set for the same title and keep every other set.
export function withItemSet(sets: ItemSets, itemSet: ItemSet): ItemSets {
    return {
        ...sets,
        itemSets: [
            ...sets.itemSets.filter((s) => s.title !== itemSet.title),
            itemSet,
        ],
    };
}
