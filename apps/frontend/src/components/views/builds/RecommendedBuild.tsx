import { Component, For, Show, createMemo, createSignal } from "solid-js";
import { Panel, PanelHeader } from "../../common/Panel";
import { Button } from "../../common/Button";
import { useBuild } from "../../../contexts/BuildContext";
import { useDataset } from "../../../contexts/DatasetContext";
import { ClientState, useLolClient } from "../../../contexts/LolClientContext";
import {
    recommendRunePage,
    recommendSummonerSpells,
} from "@draftgap/core/src/builds/recommended";
import {
    createRunePage,
    getRunePages,
    setCurrentRunePage,
    setSummonerSpells,
    updateRunePage,
} from "../../../api/lcu-api";

// Pages whose name starts with this are created by Draft Coach and reused,
// so importing never touches the player's own pages. No trailing space: the
// client trims page names, so a page renamed to "DC: " is saved as "DC:".
const PAGE_PREFIX = "DC:";
const FLASH = 4;
const CDRAGON =
    "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1";
// Stat shard icons by perk id (the dataset has no icon for them).
const SHARD_ICONS: Record<number, string> = {
    5001: "statmodshealthscalingicon",
    5005: "statmodsattackspeedicon",
    5007: "statmodscdrscalingicon",
    5008: "statmodsadaptiveforceicon",
    5010: "statmodsmovementspeedicon",
    5011: "statmodshealthplusicon",
    5013: "statmodstenacityicon",
};

type Status = { type: "ok" | "error"; message: string } | undefined;

export const RecommendedBuild: Component = () => {
    const { dataset } = useDataset();
    const { buildAnalysisResult, partialBuildDataset, championKey } =
        useBuild();
    const { clientState, champSelectSession } = useLolClient();

    const runePage = createMemo(() =>
        recommendRunePage(
            dataset()!,
            partialBuildDataset()!,
            buildAnalysisResult()!.runes,
        ),
    );
    const spells = createMemo(() =>
        recommendSummonerSpells(
            partialBuildDataset()!,
            buildAnalysisResult()!.summonerSpells,
        ),
    );

    const championName = () =>
        dataset()!.championData[championKey()!]?.name ?? "";
    const runeName = (id: number) =>
        dataset()!.runeData[id]?.name ??
        dataset()!.statShardData[id]?.name ??
        String(id);
    const runeIcon = (id: number) => {
        const rune = dataset()!.runeData[id];
        if (rune) return `${CDRAGON}/${rune.icon.toLowerCase()}`;
        const shard = SHARD_ICONS[id];
        return shard ? `${CDRAGON}/perk-images/statmods/${shard}.png` : "";
    };
    const spellIcon = (id: number) =>
        `https://ddragon.leagueoflegends.com/cdn/${dataset()!.version}/img/spell/${
            dataset()!.summonerSpellData[id]?.id
        }.png`;

    const [busy, setBusy] = createSignal(false);
    const [status, setStatus] = createSignal<Status>();
    const clientConnected = () =>
        clientState() === ClientState.MainMenu ||
        clientState() === ClientState.InChampSelect;
    const inChampSelect = () => clientState() === ClientState.InChampSelect;

    async function run(action: () => Promise<string>) {
        setBusy(true);
        setStatus(undefined);
        try {
            setStatus({ type: "ok", message: await action() });
        } catch (e) {
            console.error("Import failed", e);
            setStatus({ type: "error", message: errorMessage(e) });
        } finally {
            setBusy(false);
        }
    }

    const importRunes = () => {
        // Read reactive values now, not after awaiting.
        const page = runePage()!;
        const name = `${PAGE_PREFIX} ${championName()}`.slice(0, 25);
        return run(async () => {
            const pages = await getRunePages();
            const existing = pages.find(
                (p) => p.isEditable && p.name.startsWith(PAGE_PREFIX),
            );

            if (existing) {
                await updateRunePage({
                    ...existing,
                    ...page,
                    name,
                    current: true,
                });
                await setCurrentRunePage(existing.id);
            } else {
                try {
                    await createRunePage({
                        ...page,
                        name,
                        isEditable: true,
                        current: true,
                    });
                } catch (e) {
                    throw new Error(
                        "No hay hueco para una página nueva. Renombra una de tus páginas para que empiece por «DC:» y Draft Coach la usará.",
                        { cause: e },
                    );
                }
            }
            return `Página «${name}» importada.`;
        });
    };

    const importSpells = () => {
        let [spell1, spell2] = spells()!;
        // Keep Flash on the key the player already uses for it.
        const me = champSelectSession.myTeam.find(
            (p) => p.cellId === champSelectSession.localPlayerCellId,
        );
        const flashSecond = me?.spell2Id === FLASH;
        if (spell1 === FLASH && flashSecond) {
            [spell1, spell2] = [spell2, spell1];
        } else if (spell2 === FLASH && !flashSecond) {
            [spell1, spell2] = [spell2, spell1];
        }
        return run(async () => {
            await setSummonerSpells(spell1, spell2);
            return "Hechizos importados.";
        });
    };

    return (
        <Panel>
            <PanelHeader>Recomendado</PanelHeader>
            <Show
                when={runePage()}
                fallback={
                    <p class="text-neutral-400">
                        No hay datos suficientes para recomendar runas.
                    </p>
                }
            >
                {(page) => (
                    <div class="flex flex-wrap items-center gap-6">
                        <div class="flex items-center gap-2">
                            <For each={page().selectedPerkIds}>
                                {(id, i) => (
                                    <img
                                        src={runeIcon(id)}
                                        alt={runeName(id)}
                                        title={runeName(id)}
                                        classList={{
                                            "w-12 h-12": i() === 0,
                                            "w-8 h-8": i() > 0 && i() < 6,
                                            "w-6 h-6": i() >= 6,
                                            "ml-3": i() === 4 || i() === 6,
                                        }}
                                    />
                                )}
                            </For>
                        </div>
                        <Show when={spells()}>
                            {(pair) => (
                                <div class="flex gap-1">
                                    <For each={pair()}>
                                        {(id) => (
                                            <img
                                                src={spellIcon(id)}
                                                alt={
                                                    dataset()!
                                                        .summonerSpellData[id]
                                                        ?.name
                                                }
                                                title={
                                                    dataset()!
                                                        .summonerSpellData[id]
                                                        ?.name
                                                }
                                                class="w-9 h-9 rounded-sm"
                                            />
                                        )}
                                    </For>
                                </div>
                            )}
                        </Show>
                        <div class="flex gap-2">
                            <Button
                                variant="secondary"
                                disabled={busy() || !clientConnected()}
                                onClick={importRunes}
                            >
                                Importar runas
                            </Button>
                            <Button
                                variant="secondary"
                                disabled={
                                    busy() || !inChampSelect() || !spells()
                                }
                                onClick={importSpells}
                            >
                                Importar hechizos
                            </Button>
                        </div>
                    </div>
                )}
            </Show>
            <p class="text-neutral-500 text-sm mt-3">
                <Show
                    when={clientConnected()}
                    fallback="Abre el cliente del LoL para importar."
                >
                    <Show when={!inChampSelect()}>
                        Los hechizos solo se pueden importar en la selección de
                        campeones.
                    </Show>
                </Show>
            </p>
            <Show when={status()}>
                {(s) => (
                    <p
                        class="text-sm mt-2"
                        classList={{
                            "text-green-400": s().type === "ok",
                            "text-red-400": s().type === "error",
                        }}
                    >
                        {s().message}
                    </p>
                )}
            </Show>
        </Panel>
    );
};

function errorMessage(e: unknown) {
    if (e instanceof Error) return e.message;
    return `Error del cliente del LoL: ${String(e)}`;
}
