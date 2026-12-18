import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, ChevronUp, MapPin, Search } from "lucide-react";
import Button from "../../../../components/common/Button";
import Input from "../../../../components/common/Input";
import Chip from "../../../../components/ui/Chip";
import {
    inventorySiteLabel,
    type InventoryLocation,
    type InventorySite,
} from "../../../../lib/inventoryApi";
import {
    encodeTransferEndpoint,
    endpointLabel,
    type TransferEndpoint,
} from "./transferEndpoints";

type DraftState = {
    site: InventorySite | null;
    /** 사이트 이후 선택된 위치 id 체인(루트 → …) */
    path: string[];
    /** path 끝 노드에 대해 '직접 보관'으로 확정했는지 */
    direct: boolean;
    unlocated: boolean;
};

/** 현재 버튼 그룹이 표시되는 단계 */
type ViewStep =
    | { kind: "site" }
    | { kind: "root" }
    | { kind: "child"; parentDepth: number };

const EMPTY_DRAFT: DraftState = {
    site: null,
    path: [],
    direct: false,
    unlocated: false,
};

/** 그리드에 바로 노출하는 최대 개수(초과 시 더보기·검색) */
const VISIBLE_SOFT_LIMIT = 12;
/** 이 개수 이상이면 검색 입력 제공 */
const SEARCH_THRESHOLD = 16;

function sortLocations(list: InventoryLocation[]): InventoryLocation[] {
    return list
        .slice()
        .sort(
            (a, b) =>
                a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ko")
        );
}

function childrenOf(
    locations: InventoryLocation[],
    parentId: string | null,
    site: InventorySite
): InventoryLocation[] {
    return sortLocations(
        locations.filter((l) => l.parentId === parentId && l.site === site)
    );
}

function isTeamRoot(loc: InventoryLocation): boolean {
    return loc.site === "workteam" && loc.parentId == null;
}

function hydrateFromValue(
    value: TransferEndpoint | null,
    locations: InventoryLocation[]
): DraftState {
    if (!value) return EMPTY_DRAFT;
    if (value.kind === "unlocated") {
        return { site: "factory", path: [], direct: false, unlocated: true };
    }
    if (value.kind === "team_scope") {
        return {
            site: "workteam",
            path: [value.teamId],
            direct: true,
            unlocated: false,
        };
    }
    if (value.kind === "location") {
        const byId = new Map(locations.map((l) => [l.id, l]));
        const loc = byId.get(value.locationId);
        if (!loc) return EMPTY_DRAFT;
        const chain: string[] = [];
        let cur: string | null = value.locationId;
        const seen = new Set<string>();
        while (cur && byId.has(cur) && !seen.has(cur)) {
            seen.add(cur);
            chain.unshift(cur);
            cur = byId.get(cur)!.parentId;
        }
        const kids = childrenOf(locations, value.locationId, loc.site);
        return {
            site: loc.site,
            path: chain,
            direct: kids.length > 0,
            unlocated: false,
        };
    }
    return EMPTY_DRAFT;
}

function viewStepFromDraft(draft: DraftState, locations: InventoryLocation[]): ViewStep {
    if (!draft.site) return { kind: "site" };
    if (draft.unlocated || draft.path.length === 0) return { kind: "root" };
    const lastId = draft.path[draft.path.length - 1]!;
    const last = locations.find((l) => l.id === lastId);
    if (!last) return { kind: "root" };
    const kids = childrenOf(locations, last.id, last.site);
    if (draft.direct || kids.length > 0) {
        return { kind: "child", parentDepth: draft.path.length - 1 };
    }
    if (draft.path.length === 1) return { kind: "root" };
    return { kind: "child", parentDepth: draft.path.length - 2 };
}

function levelLabel(site: InventorySite, step: ViewStep): string {
    if (step.kind === "site") return "보관 구분";
    if (step.kind === "root") {
        return site === "workteam" ? "작업팀" : "보관 위치";
    }
    return step.parentDepth === 0 ? "보관 위치" : "세부 위치";
}

function gridClassForStep(site: InventorySite | null, step: ViewStep): string {
    if (step.kind === "site") return "grid grid-cols-2 gap-1.5";
    if (step.kind === "root" && site === "workteam") {
        return "grid grid-cols-3 gap-1.5";
    }
    return "grid grid-cols-2 gap-1.5";
}

interface InventoryTransferDestinationPickerProps {
    locations: InventoryLocation[];
    value: TransferEndpoint | null;
    onChange: (endpoint: TransferEndpoint | null) => void;
    disabled?: boolean;
}

export default function InventoryTransferDestinationPicker({
    locations,
    value,
    onChange,
    disabled = false,
}: InventoryTransferDestinationPickerProps) {
    const [expanded, setExpanded] = useState(() => !value);
    const [draft, setDraft] = useState<DraftState>(() =>
        hydrateFromValue(value, locations)
    );
    const [viewStep, setViewStep] = useState<ViewStep>(() =>
        value ? { kind: "site" } : { kind: "site" }
    );
    const [showAllOptions, setShowAllOptions] = useState(false);
    const [optionQuery, setOptionQuery] = useState("");
    /** onChange(null)로 인한 동기화가 진행 중 draft를 덮어쓰지 않도록 */
    const skipValueSyncRef = useRef(false);
    const valueKey = value ? encodeTransferEndpoint(value) : "";

    useEffect(() => {
        if (skipValueSyncRef.current) {
            skipValueSyncRef.current = false;
            return;
        }
        if (!valueKey) {
            setDraft(EMPTY_DRAFT);
            setViewStep({ kind: "site" });
            setExpanded(true);
            setShowAllOptions(false);
            setOptionQuery("");
            return;
        }
        const next = hydrateFromValue(value, locations);
        setDraft(next);
        setViewStep(viewStepFromDraft(next, locations));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- sync on committed value only
    }, [valueKey]);

    useEffect(() => {
        setShowAllOptions(false);
        setOptionQuery("");
    }, [viewStep]);

    const pathLabel = useMemo(
        () => (value ? endpointLabel(value, locations) : ""),
        [value, locations]
    );

    const showPicker = expanded || !value;

    const crumbs = useMemo(() => {
        if (!draft.site) return [] as Array<{ key: string; label: string; target: ViewStep }>;
        const items: Array<{ key: string; label: string; target: ViewStep }> = [
            {
                key: "site",
                label: inventorySiteLabel(draft.site),
                target: { kind: "site" },
            },
        ];
        if (viewStep.kind === "site") return [];

        const maxPathIndex =
            viewStep.kind === "root"
                ? -1
                : viewStep.parentDepth;

        for (let i = 0; i <= maxPathIndex; i++) {
            const id = draft.path[i];
            if (!id) break;
            const loc = locations.find((l) => l.id === id);
            if (!loc) break;
            items.push({
                key: id,
                label: loc.name,
                target:
                    i === 0
                        ? { kind: "root" }
                        : { kind: "child", parentDepth: i - 1 },
            });
        }
        return items;
    }, [draft.site, draft.path, locations, viewStep]);

    const complete = (endpoint: TransferEndpoint, nextDraft: DraftState) => {
        setDraft(nextDraft);
        onChange(endpoint);
        setExpanded(false);
        setViewStep(viewStepFromDraft(nextDraft, locations));
    };

    const clearDestination = (nextDraft: DraftState, nextStep: ViewStep) => {
        setDraft(nextDraft);
        setViewStep(nextStep);
        if (value) {
            skipValueSyncRef.current = true;
            onChange(null);
        }
    };

    const selectSite = (site: InventorySite) => {
        if (disabled) return;
        clearDestination(
            { site, path: [], direct: false, unlocated: false },
            { kind: "root" }
        );
        setExpanded(true);
    };

    const selectUnlocated = () => {
        if (disabled) return;
        complete(
            { kind: "unlocated" },
            { site: "factory", path: [], direct: false, unlocated: true }
        );
    };

    const selectLocationAt = (depth: number, loc: InventoryLocation) => {
        if (disabled || !draft.site) return;
        const nextPath = [...draft.path.slice(0, depth), loc.id];
        const kids = childrenOf(locations, loc.id, loc.site);

        if (kids.length === 0) {
            const endpoint = isTeamRoot(loc)
                ? ({ kind: "team_scope", teamId: loc.id } as const)
                : ({ kind: "location", locationId: loc.id } as const);
            complete(endpoint, {
                site: loc.site,
                path: nextPath,
                direct: false,
                unlocated: false,
            });
            return;
        }

        clearDestination(
            {
                site: loc.site,
                path: nextPath,
                direct: false,
                unlocated: false,
            },
            { kind: "child", parentDepth: depth }
        );
        setExpanded(true);
    };

    const selectDirectAt = (parent: InventoryLocation) => {
        if (disabled) return;
        const depth = draft.path.indexOf(parent.id);
        const nextPath =
            depth >= 0 ? draft.path.slice(0, depth + 1) : [...draft.path, parent.id];
        const endpoint = isTeamRoot(parent)
            ? ({ kind: "team_scope", teamId: parent.id } as const)
            : ({ kind: "location", locationId: parent.id } as const);
        complete(endpoint, {
            site: parent.site,
            path: nextPath,
            direct: true,
            unlocated: false,
        });
    };

    const goToCrumb = (target: ViewStep) => {
        if (disabled) return;
        if (target.kind === "site") {
            clearDestination(EMPTY_DRAFT, { kind: "site" });
            setExpanded(true);
            return;
        }
        if (target.kind === "root") {
            clearDestination(
                {
                    site: draft.site,
                    path: [],
                    direct: false,
                    unlocated: false,
                },
                { kind: "root" }
            );
            setExpanded(true);
            return;
        }
        const keep = draft.path.slice(0, target.parentDepth + 1);
        clearDestination(
            {
                site: draft.site,
                path: keep,
                direct: false,
                unlocated: false,
            },
            target
        );
        setExpanded(true);
    };

    const toggleExpanded = () => {
        if (disabled) return;
        setExpanded((prev) => {
            const next = !prev;
            if (next && value) {
                const hydrated = hydrateFromValue(value, locations);
                setDraft(hydrated);
                setViewStep(viewStepFromDraft(hydrated, locations));
            }
            return next;
        });
    };

    const currentOptions = useMemo(() => {
        if (!draft.site || viewStep.kind === "site") return [] as InventoryLocation[];
        if (viewStep.kind === "root") {
            return childrenOf(locations, null, draft.site);
        }
        const parentId = draft.path[viewStep.parentDepth];
        if (!parentId) return [];
        const parent = locations.find((l) => l.id === parentId);
        if (!parent) return [];
        return childrenOf(locations, parent.id, parent.site);
    }, [draft.path, draft.site, locations, viewStep]);

    const filteredOptions = useMemo(() => {
        const q = optionQuery.trim().toLowerCase();
        if (!q) return currentOptions;
        return currentOptions.filter((o) => o.name.toLowerCase().includes(q));
    }, [currentOptions, optionQuery]);

    const visibleOptions =
        showAllOptions || filteredOptions.length <= VISIBLE_SOFT_LIMIT
            ? filteredOptions
            : filteredOptions.slice(0, VISIBLE_SOFT_LIMIT);
    const hiddenCount = filteredOptions.length - visibleOptions.length;

    const directParent =
        viewStep.kind === "child"
            ? locations.find((l) => l.id === draft.path[viewStep.parentDepth])
            : null;

    const selectedIdForStep = (() => {
        if (viewStep.kind === "root") return draft.path[0] ?? null;
        if (viewStep.kind === "child") {
            return draft.path[viewStep.parentDepth + 1] ?? null;
        }
        return null;
    })();

    const directSelected =
        !!directParent &&
        draft.direct &&
        draft.path.length === (viewStep.kind === "child" ? viewStep.parentDepth + 1 : -1);

    return (
        <div
            className="space-y-2"
            data-testid="inventory-transfer-destination-picker"
        >
            <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-wide text-gray-400">
                    도착지 (TO)
                </p>
                {value || draft.site ? (
                    <button
                        type="button"
                        onClick={toggleExpanded}
                        disabled={disabled}
                        className="inline-flex items-center gap-0.5 text-[11px] font-medium text-gray-500 hover:text-gray-800 disabled:opacity-40"
                    >
                        {showPicker ? (
                            <>
                                접기
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                            </>
                        ) : (
                            <>
                                변경
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                            </>
                        )}
                    </button>
                ) : null}
            </div>

            {value && !showPicker ? (
                <button
                    type="button"
                    onClick={toggleExpanded}
                    disabled={disabled}
                    className="flex w-full items-center gap-2 rounded-lg bg-sky-50 px-3 py-2.5 text-left text-sm text-sky-950 disabled:opacity-50"
                    data-testid="inventory-transfer-destination-summary"
                >
                    <MapPin className="h-4 w-4 shrink-0 text-sky-600" aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-medium">
                        {pathLabel}으로 이동
                    </span>
                    <Check className="h-4 w-4 shrink-0 text-sky-600" aria-hidden />
                </button>
            ) : null}

            {showPicker ? (
                <div className="space-y-2">
                    {crumbs.length > 0 ? (
                        <nav
                            aria-label="선택 경로"
                            className="flex flex-wrap items-center gap-1.5"
                        >
                            {crumbs.map((crumb, index) => (
                                <span
                                    key={crumb.key}
                                    className="inline-flex items-center gap-1.5"
                                >
                                    {index > 0 ? (
                                        <ChevronRight
                                            className="h-3.5 w-3.5 shrink-0 text-gray-300"
                                            aria-hidden
                                        />
                                    ) : null}
                                    <Chip
                                        color="blue-600"
                                        variant="solid"
                                        size="sm"
                                        className={
                                            disabled
                                                ? "pointer-events-none opacity-40"
                                                : ""
                                        }
                                        onClick={
                                            disabled
                                                ? undefined
                                                : () => goToCrumb(crumb.target)
                                        }
                                    >
                                        {crumb.label}
                                    </Chip>
                                </span>
                            ))}
                        </nav>
                    ) : null}

                    <LevelBlock
                        label={
                            draft.site
                                ? levelLabel(draft.site, viewStep)
                                : levelLabel("factory", { kind: "site" })
                        }
                    >
                        {viewStep.kind === "site" ? (
                            <div className={gridClassForStep(null, viewStep)}>
                                {(["factory", "workteam"] as InventorySite[]).map(
                                    (site) => (
                                        <ChoiceButton
                                            key={site}
                                            selected={draft.site === site}
                                            disabled={disabled}
                                            onClick={() => selectSite(site)}
                                        >
                                            {inventorySiteLabel(site)}
                                        </ChoiceButton>
                                    )
                                )}
                            </div>
                        ) : (
                            <>
                                {directParent ? (
                                    <ChoiceButton
                                        selected={directSelected}
                                        disabled={disabled}
                                        onClick={() => selectDirectAt(directParent)}
                                        fullWidth
                                        tone="accent"
                                    >
                                        세부 위치 미지정
                                    </ChoiceButton>
                                ) : null}

                                {currentOptions.length >= SEARCH_THRESHOLD ||
                                optionQuery ? (
                                    <div className="relative mb-1.5">
                                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
                                        <Input
                                            value={optionQuery}
                                            onChange={setOptionQuery}
                                            placeholder="위치 검색"
                                            disabled={disabled}
                                            className="!h-8 pl-8 !text-[12px]"
                                        />
                                    </div>
                                ) : null}

                                <div
                                    className={gridClassForStep(draft.site, viewStep)}
                                >
                                    {viewStep.kind === "root" &&
                                    draft.site === "factory" ? (
                                        <ChoiceButton
                                            selected={draft.unlocated}
                                            disabled={disabled}
                                            onClick={selectUnlocated}
                                        >
                                            위치 미지정
                                        </ChoiceButton>
                                    ) : null}
                                    {visibleOptions.map((opt) => (
                                        <ChoiceButton
                                            key={opt.id}
                                            selected={
                                                !draft.unlocated &&
                                                selectedIdForStep === opt.id
                                            }
                                            disabled={disabled}
                                            onClick={() =>
                                                selectLocationAt(
                                                    viewStep.kind === "root"
                                                        ? 0
                                                        : viewStep.parentDepth + 1,
                                                    opt
                                                )
                                            }
                                        >
                                            {opt.name}
                                        </ChoiceButton>
                                    ))}
                                </div>

                                {hiddenCount > 0 ? (
                                    <button
                                        type="button"
                                        disabled={disabled}
                                        onClick={() => setShowAllOptions(true)}
                                        className="mt-1.5 w-full rounded-lg border border-dashed border-gray-200 py-2 text-[12px] font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40"
                                    >
                                        나머지 {hiddenCount}개 더 보기
                                    </button>
                                ) : null}

                                {filteredOptions.length === 0 &&
                                !(
                                    viewStep.kind === "root" &&
                                    draft.site === "factory"
                                ) ? (
                                    <p className="py-2 text-center text-[12px] text-gray-400">
                                        {optionQuery
                                            ? "검색 결과가 없습니다."
                                            : "하위 위치가 없습니다."}
                                    </p>
                                ) : null}
                            </>
                        )}
                    </LevelBlock>
                </div>
            ) : null}
        </div>
    );
}

function LevelBlock({
    label,
    children,
}: {
    label: string;
    children: ReactNode;
}) {
    return (
        <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-gray-500">{label}</p>
            {children}
        </div>
    );
}

function ChoiceButton({
    selected,
    disabled,
    onClick,
    children,
    fullWidth = false,
    tone = "default",
}: {
    selected: boolean;
    disabled?: boolean;
    onClick: () => void;
    children: ReactNode;
    fullWidth?: boolean;
    /** 직접 보관 등 구분용 */
    tone?: "default" | "accent";
}) {
    const base =
        "!h-auto min-h-8 w-full !whitespace-normal !rounded-lg px-2 py-1.5 !text-[12px] !leading-snug";
    const toneClass =
        tone === "accent"
            ? selected
                ? "!border-sky-600 !bg-sky-600 text-white hover:!bg-sky-700 focus:ring-sky-600"
                : "!border-sky-200 !bg-sky-50 text-sky-800 hover:!bg-sky-100 focus:ring-sky-500"
            : selected
              ? "!bg-slate-900 text-white hover:!bg-slate-800 focus:ring-slate-900"
              : "!bg-gray-50 text-gray-800";

    return (
        <Button
            type="button"
            size="xs"
            variant={selected ? "primary" : "outline"}
            disabled={disabled}
            onClick={onClick}
            fullWidth={fullWidth}
            className={`${base} ${toneClass}`}
        >
            <span className="line-clamp-2 text-center">{children}</span>
        </Button>
    );
}
