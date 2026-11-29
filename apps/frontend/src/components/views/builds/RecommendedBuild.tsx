import { Component, For, Show, createMemo, createSignal } from "solid-js";
import { createQuery } from "@tanstack/solid-query";
import { Panel, PanelHeader } from "../../common/Panel";
import { Button } from "../../common/Button";
import { useBuild } from "../../../contexts/BuildContext";
import { useDataset } from "../../../contexts/DatasetContext";
import { ClientState, useLolClient } from "../../../contexts/LolClientContext";
import {
    BuildOption,
    BuildOptionKind,
    getBuildOptions,
    getEnemyProfile,
} from "@draftgap/core/src/builds/build-options";
import { buildItemSet, withItemSet } from "@draftgap/core/src/builds/item-set";
import {
    createRunePage,
    getItemSets,
    getRunePages,
    putItemSets,
    setCurrentRunePage,
    setSummonerSpells,
    updateRunePage,
} from "../../../api/lcu-api";
import { fetchDdragonBuildData } from "../../../api/ddragon-api";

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

const OPTION_TEXT: Record<BuildOptionKind, { label: string; help: string }> = {
    popular: {
        label: "Popular",
        help: "Lo que más se juega con este campeón (estilo u.gg).",
    },
    best: {
        label: "Mejor winrate",
        help: "Lo que mejor resultado da, entre lo que usa al menos el 5% de los jugadores, teniendo en cuenta a los rivales.",
    },
    situational: {
        label: "Contra este equipo",
        help: "La mejor build adaptada al equipo rival:",
    },
    alternative: {
        label: "Alternativa",
        help: "Opciones menos habituales (al menos el 1% de partidas) con buenos resultados.",
    },
};

type Status = { type: "ok" | "error"; message: string } | undefined;

export const RecommendedBuild: Component = () => {
    const { dataset } = useDataset();
    const {
        buildAnalysisResult,
        partialBuildDataset,
        championKey,
        theirTeamComp,
    } = useBuild();
    const { clientState, champSelectSession, currentSummonerId } =
        useLolClient();

    const ddragon = createQuery(() => ({
        queryKey: ["ddragon-build-data", dataset()?.version],
        queryFn: () => fetchDdragonBuildData(dataset()!.version),
        enabled: !!dataset(),
        staleTime: Infinity,
    }));

    const options = createMemo(() => {
        const data = ddragon.data;
        if (!data) return [];
        const profile = getEnemyProfile(
            dataset()!,
            theirTeamComp() ?? new Map(),
            data.championTags,
        );
        return getBuildOptions(
            dataset()!,
            partialBuildDataset()!,
            buildAnalysisResult()!,
            data.itemInfo,
            profile,
        );
    });
    const [selectedKind, setSelectedKind] =
        createSignal<BuildOptionKind>("situational");
    const selected = () => options().find((o) => o.kind === selectedKind());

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
    const ddragonImg = (path: string) =>
        `https://ddragon.leagueoflegends.com/cdn/${dataset()!.version}/img/${path}.png`;
    const spellName = (id: number) =>
        dataset()!.summonerSpellData[id]?.name ?? String(id);
    const itemName = (id: number) =>
        ddragon.data?.itemNames[id] ??
        dataset()!.itemData[id]?.name ??
        String(id);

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
        const page = selected()?.runes;
        if (!page) return;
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

    const importItems = () => {
        const option = selected();
        const summonerId = currentSummonerId();
        if (!option || summonerId === undefined) return;
        const itemSet = buildItemSet(
            option,
            championKey()!,
            championName(),
            crypto.randomUUID(),
        );
        return run(async () => {
            // The client replaces all sets at once: keep everyone else's.
            const sets = await getItemSets(summonerId);
            await putItemSets(summonerId, withItemSet(sets, itemSet));
            return `Set de objetos «${itemSet.title}» importado. Lo verás en la tienda de la partida.`;
        });
    };

    const importSpells = () => {
        const spells = selected()?.spells;
        if (!spells) return;
        let [spell1, spell2] = spells;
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

    const ItemIcons = (props: { ids: number[]; size?: string }) => (
        <For each={props.ids}>
            {(id) => (
                <img
                    src={ddragonImg(`item/${id}`)}
                    alt={itemName(id)}
                    title={itemName(id)}
                    class={`${props.size ?? "w-10 h-10"} rounded-sm`}
                />
            )}
        </For>
    );

    const OptionDetails = (props: { option: BuildOption }) => (
        <div class="flex flex-col gap-4">
            <div class="text-neutral-400 text-sm">
                {OPTION_TEXT[props.option.kind].help}
                <Show when={props.option.kind === "situational"}>
                    <ul class="list-disc ml-5 mt-1 text-neutral-200">
                        <For each={props.option.reasons}>
                            {(reason) => <li>{reason}</li>}
                        </For>
                    </ul>
                </Show>
            </div>
            <div class="flex flex-wrap items-end gap-6">
                <Show when={props.option.runes}>
                    {(page) => (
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
                    )}
                </Show>
                <Show when={props.option.spells}>
                    {(pair) => (
                        <div class="flex gap-1">
                            <For each={pair()}>
                                {(id) => (
                                    <img
                                        src={ddragonImg(
                                            `spell/${dataset()!.summonerSpellData[id]?.id}`,
                                        )}
                                        alt={spellName(id)}
                                        title={spellName(id)}
                                        class="w-9 h-9 rounded-sm"
                                    />
                                )}
                            </For>
                        </div>
                    )}
                </Show>
            </div>
            <div class="flex flex-wrap items-center gap-6">
                <div class="flex flex-col gap-1">
                    <span class="text-xs uppercase text-neutral-500">
                        Inicio
                    </span>
                    <div class="flex gap-1">
                        <ItemIcons
                            ids={props.option.startingItems}
                            size="w-8 h-8"
                        />
                    </div>
                </div>
                <Show when={props.option.boots}>
                    {(boots) => (
                        <div class="flex flex-col gap-1">
                            <span class="text-xs uppercase text-neutral-500">
                                Botas
                            </span>
                            <ItemIcons ids={[boots()]} />
                        </div>
                    )}
                </Show>
                <div class="flex flex-col gap-1">
                    <span class="text-xs uppercase text-neutral-500">
                        Objetos principales
                    </span>
                    <div class="flex items-center gap-1">
                        <For each={props.option.coreItems}>
                            {(id, i) => (
                                <>
                                    <Show when={i() > 0}>
                                        <span class="text-neutral-500">›</span>
                                    </Show>
                                    <ItemIcons ids={[id]} />
                                </>
                            )}
                        </For>
                    </div>
                </div>
            </div>
        </div>
    );

    return (
        <Panel>
            <PanelHeader>Recomendado</PanelHeader>
            <Show
                when={!ddragon.isLoading}
                fallback={<p class="text-neutral-400">Cargando…</p>}
            >
                <div class="flex flex-wrap gap-2 mb-4">
                    <For each={options()}>
                        {(option) => (
                            <button
                                class="px-3 py-1 rounded-md text-sm uppercase"
                                classList={{
                                    "bg-neutral-200 text-neutral-900":
                                        option.kind === selectedKind(),
                                    "bg-neutral-800 text-neutral-300 hover:bg-neutral-700":
                                        option.kind !== selectedKind(),
                                }}
                                onClick={() => setSelectedKind(option.kind)}
                            >
                                {OPTION_TEXT[option.kind].label}
                            </button>
                        )}
                    </For>
                </div>
                <Show
                    when={selected()}
                    fallback={
                        <p class="text-neutral-400">
                            No hay datos suficientes para recomendar una build.
                        </p>
                    }
                >
                    {(option) => <OptionDetails option={option()} />}
                </Show>
                <div class="flex flex-wrap items-center gap-2 mt-4">
                    <Button
                        variant="secondary"
                        disabled={
                            busy() || !clientConnected() || !selected()?.runes
                        }
                        onClick={importRunes}
                    >
                        Importar runas
                    </Button>
                    <Button
                        variant="secondary"
                        disabled={
                            busy() ||
                            !clientConnected() ||
                            currentSummonerId() === undefined ||
                            !selected()?.coreItems.length
                        }
                        onClick={importItems}
                    >
                        Importar objetos
                    </Button>
                    <Button
                        variant="secondary"
                        disabled={
                            busy() || !inChampSelect() || !selected()?.spells
                        }
                        onClick={importSpells}
                    >
                        Importar hechizos
                    </Button>
                </div>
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
