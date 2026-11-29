import { invoke } from "@tauri-apps/api/core";
import { ItemSets } from "@draftgap/core/src/builds/item-set";
import {
    LolChampSelectChampSelectSession,
    LolChampSelectGridChampions,
    LolSummonerSummoner,
} from "../types/Lcu";

export async function getChampSelectSession(): Promise<LolChampSelectChampSelectSession | null> {
    return (await invoke(
        "get_champ_select_session",
    )) as LolChampSelectChampSelectSession | null;
}

export async function getCurrentSummoner(): Promise<LolSummonerSummoner | null> {
    return (await invoke("get_current_summoner")) as LolSummonerSummoner | null;
}

export async function getGridChampions(): Promise<LolChampSelectGridChampions | null> {
    return (await invoke(
        "get_grid_champions",
    )) as LolChampSelectGridChampions | null;
}

export async function getPickableChampionIds(): Promise<number[] | null> {
    return (await invoke("get_pickable_champion_ids")) as number[] | null;
}

// Writes go through lcu_write, which only allows rune pages and the
// summoner spells of the current champion select.
async function lcuWrite(method: string, path: string, body?: unknown) {
    return await invoke("lcu_write", { method, path, body });
}

export type LcuRunePage = {
    id: number;
    name: string;
    isEditable: boolean;
    primaryStyleId: number;
    subStyleId: number;
    selectedPerkIds: number[];
    current: boolean;
};

export async function getRunePages() {
    return ((await lcuWrite("GET", "lol-perks/v1/pages")) ??
        []) as LcuRunePage[];
}

export async function createRunePage(page: Omit<LcuRunePage, "id">) {
    return (await lcuWrite("POST", "lol-perks/v1/pages", page)) as LcuRunePage;
}

export async function updateRunePage(page: LcuRunePage) {
    await lcuWrite("PUT", `lol-perks/v1/pages/${page.id}`, page);
}

export async function setCurrentRunePage(id: number) {
    await lcuWrite("PUT", "lol-perks/v1/currentpage", id);
}

export async function getItemSets(summonerId: number) {
    return (await lcuWrite(
        "GET",
        `lol-item-sets/v1/item-sets/${summonerId}/sets`,
    )) as ItemSets;
}

// Replaces all of the player's item sets: always send back the ones read.
export async function putItemSets(summonerId: number, sets: ItemSets) {
    await lcuWrite(
        "PUT",
        `lol-item-sets/v1/item-sets/${summonerId}/sets`,
        sets,
    );
}

export async function setSummonerSpells(spell1Id: number, spell2Id: number) {
    await lcuWrite("PATCH", "lol-champ-select/v1/session/my-selection", {
        spell1Id,
        spell2Id,
    });
}
