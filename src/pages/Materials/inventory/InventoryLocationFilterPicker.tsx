import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Search } from "lucide-react";
import Button from "../../../components/common/Button";
import Input from "../../../components/common/Input";
import Chip from "../../../components/ui/Chip";
import {
    inventorySiteLabel,
    type InventoryLocation,
    type InventorySite,
} from "../../../lib/inventoryApi";
import { locationPathLabel } from "./transfer/transferEndpoints";

export type InventoryLocationFilterValue = {
    site: InventorySite | "";
    locationId: string;
};

type ViewStep =
    | { kind: "site" }
    | { kind: "root" }
    | { kind: "child"; parentDepth: number };

type DraftState = {
    site: InventorySite | null;
    path: string[];
};

const EMPTY_DRAFT: DraftState = { site: null, path: [] };
const VISIBLE_SOFT_LIMIT = 12;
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

function hydrateDraft(
    value: InventoryLocationFilterValue,
    locations: InventoryLocation[]
): DraftState {
    if (value.locationId) {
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
        return { site: loc.site, path: chain };
    }
    if (value.site) return { site: value.site, path: [] };
    return EMPTY_DRAFT;
}

function viewStepFromDraft(
    draft: DraftState,
    locations: InventoryLocation[],
    value: InventoryLocationFilterValue
): ViewStep {
    if (!draft.site) return { kind: "site" };
    if (draft.path.length === 0) return { kind: "root" };
    const lastId = draft.path[draft.path.length - 1]!;
    const last = locations.find((l) => l.id === lastId);
    if (!last) return { kind: "root" };
    const kids = childrenOf(locations, last.id, last.site);
    // 확정값이 해당 위치(전체)이면 그 하위 선택 단계를 보여 줌
    if (
        value.locationId === last.id ||
        kids.length > 0
    ) {
        if (kids.length > 0) {
            return { kind: "child", parentDepth: draft.path.length - 1 };
        }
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
    if (step.kind === "site") return "grid grid-cols-3 gap-1.5";
    if (step.kind === "root" && site === "workteam") {
        return "grid grid-cols-3 gap-1.5";
    }
    return "grid grid-cols-2 gap-1.5";
}

export function inventoryLocationFilterLabel(
    value: InventoryLocationFilterValue,
    locations: InventoryLocation[]
): { short: string; full: string; isSpecific: boolean } {
    if (value.locationId) {
        const loc = locations.find((l) => l.id === value.locationId);
        const full = locationPathLabel(locations, value.locationId);
        return {
            short: loc?.name ?? full,
            full,
            isSpecific: true,
        };
    }
    if (value.site) {
        const label = inventorySiteLabel(value.site);
        return { short: label, full: label, isSpecific: true };
    }
    return { short: "전체", full: "전체", isSpecific: false };
}

interface InventoryLocationFilterPickerProps {
    locations: InventoryLocation[];
    value: InventoryLocationFilterValue;
    onChange: (next: InventoryLocationFilterValue) => void;
    /** 선택 완료 시 (Popover 닫기 등) */
    onCommit?: () => void;
}

/**
 * 현황 필터용 단계별 위치 선택.
 * - '팀 전체' / '공장 전체' / '{위치} 전체' → 해당 위치(+하위) 재고 포함
 * - 이동 바구니의 '세부 위치 미지정'(직접 보관)과 다름
 */
export default function InventoryLocationFilterPicker({
    locations,
    value,
    onChange,
    onCommit,
}: InventoryLocationFilterPickerProps) {
    const [draft, setDraft] = useState<DraftState>(() =>
        hydrateDraft(value, locations)
    );
    const [viewStep, setViewStep] = useState<ViewStep>(() =>
        value.site || value.locationId
            ? viewStepFromDraft(hydrateDraft(value, locations), locations, value)
            : { kind: "site" }
    );
    const [showAllOptions, setShowAllOptions] = useState(false);
    const [optionQuery, setOptionQuery] = useState("");

    const valueKey = `${value.site}|${value.locationId}`;

    useEffect(() => {
        const next = hydrateDraft(value, locations);
        setDraft(next);
        if (!value.site && !value.locationId) {
            setViewStep({ kind: "site" });
        } else {
            setViewStep(viewStepFromDraft(next, locations, value));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- sync on filter value only
    }, [valueKey]);

    useEffect(() => {
        setShowAllOptions(false);
        setOptionQuery("");
    }, [viewStep]);

    const commit = (next: InventoryLocationFilterValue, nextDraft: DraftState) => {
        setDraft(nextDraft);
        onChange(next);
        onCommit?.();
    };

    const crumbs = useMemo(() => {
        if (!draft.site || viewStep.kind === "site") {
            return [] as Array<{ key: string; label: string; target: ViewStep }>;
        }
        const items: Array<{ key: string; label: string; target: ViewStep }> = [
            {
                key: "site",
                label: inventorySiteLabel(draft.site),
                target: { kind: "site" },
            },
        ];
        const maxPathIndex =
            viewStep.kind === "root" ? -1 : viewStep.parentDepth;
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
    }, [draft.path, draft.site, locations, viewStep]);

    const goToCrumb = (target: ViewStep) => {
        if (target.kind === "site") {
            setDraft(EMPTY_DRAFT);
            setViewStep({ kind: "site" });
            return;
        }
        if (target.kind === "root") {
            setDraft({ site: draft.site, path: [] });
            setViewStep({ kind: "root" });
            return;
        }
        setDraft({
            site: draft.site,
            path: draft.path.slice(0, target.parentDepth + 1),
        });
        setViewStep(target);
    };

    const selectAll = () => {
        commit({ site: "", locationId: "" }, EMPTY_DRAFT);
    };

    const selectSite = (site: InventorySite) => {
        setDraft({ site, path: [] });
        setViewStep({ kind: "root" });
    };

    const selectSiteWide = (site: InventorySite) => {
        commit({ site, locationId: "" }, { site, path: [] });
    };

    const selectLocationDrill = (depth: number, loc: InventoryLocation) => {
        const nextPath = [...draft.path.slice(0, depth), loc.id];
        const kids = childrenOf(locations, loc.id, loc.site);
        if (kids.length === 0) {
            commit(
                { site: "", locationId: loc.id },
                { site: loc.site, path: nextPath }
            );
            return;
        }
        setDraft({ site: loc.site, path: nextPath });
        setViewStep({ kind: "child", parentDepth: depth });
    };

    /** 상위 위치(+하위) 전체 — 필터용 */
    const selectLocationScope = (loc: InventoryLocation, path: string[]) => {
        commit(
            { site: "", locationId: loc.id },
            { site: loc.site, path }
        );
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

    const scopeParent =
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

    const siteWideSelected =
        !!draft.site &&
        !value.locationId &&
        value.site === draft.site &&
        viewStep.kind === "root";

    const scopeSelected =
        !!scopeParent && value.locationId === scopeParent.id;

    return (
        <div
            className="space-y-2"
            data-testid="inventory-location-filter-picker"
        >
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
                                onClick={() => goToCrumb(crumb.target)}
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
                        : "보관 구분"
                }
            >
                {viewStep.kind === "site" ? (
                    <div className={gridClassForStep(null, viewStep)}>
                        <ChoiceButton
                            selected={!value.site && !value.locationId}
                            onClick={selectAll}
                        >
                            전체
                        </ChoiceButton>
                        {(["factory", "workteam"] as InventorySite[]).map(
                            (site) => (
                                <ChoiceButton
                                    key={site}
                                    selected={draft.site === site}
                                    onClick={() => selectSite(site)}
                                >
                                    {inventorySiteLabel(site)}
                                </ChoiceButton>
                            )
                        )}
                    </div>
                ) : (
                    <>
                        {viewStep.kind === "root" && draft.site ? (
                            <ChoiceButton
                                selected={siteWideSelected}
                                onClick={() => selectSiteWide(draft.site!)}
                                fullWidth
                                tone="accent"
                            >
                                {draft.site === "factory"
                                    ? "공장 전체"
                                    : "작업팀 전체"}
                            </ChoiceButton>
                        ) : null}

                        {scopeParent ? (
                            <ChoiceButton
                                selected={scopeSelected}
                                onClick={() =>
                                    selectLocationScope(
                                        scopeParent,
                                        draft.path.slice(
                                            0,
                                            viewStep.kind === "child"
                                                ? viewStep.parentDepth + 1
                                                : draft.path.length
                                        )
                                    )
                                }
                                fullWidth
                                tone="accent"
                            >
                                {isTeamRoot(scopeParent)
                                    ? "팀 전체"
                                    : `${scopeParent.name} 전체`}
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
                                    className="!h-8 pl-8 !text-[12px]"
                                />
                            </div>
                        ) : null}

                        <div className={gridClassForStep(draft.site, viewStep)}>
                            {visibleOptions.map((opt) => (
                                <ChoiceButton
                                    key={opt.id}
                                    selected={
                                        selectedIdForStep === opt.id ||
                                        value.locationId === opt.id
                                    }
                                    onClick={() =>
                                        selectLocationDrill(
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
                                onClick={() => setShowAllOptions(true)}
                                className="mt-1.5 w-full rounded-lg border border-dashed border-gray-200 py-2 text-[12px] font-medium text-gray-600 hover:bg-gray-50"
                            >
                                나머지 {hiddenCount}개 더 보기
                            </button>
                        ) : null}
                    </>
                )}
            </LevelBlock>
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
            <div className="space-y-1.5">{children}</div>
        </div>
    );
}

function ChoiceButton({
    selected,
    onClick,
    children,
    fullWidth = false,
    tone = "default",
}: {
    selected: boolean;
    onClick: () => void;
    children: ReactNode;
    fullWidth?: boolean;
    tone?: "default" | "accent";
}) {
    const base =
        "!h-auto min-h-8 w-full !whitespace-normal !rounded-lg px-2 py-1.5 !text-[12px] !leading-snug";
    const toneClass =
        tone === "accent"
            ? selected
                ? "!border-sky-600 !bg-sky-600 text-white hover:!bg-sky-700 focus:ring-sky-600"
                : "!border-sky-300 !bg-sky-500 text-white hover:!bg-sky-600 focus:ring-sky-500"
            : selected
              ? "!bg-slate-900 text-white hover:!bg-slate-800 focus:ring-slate-900"
              : "!bg-gray-50 text-gray-800";

    return (
        <Button
            type="button"
            size="xs"
            variant={selected ? "primary" : "outline"}
            onClick={onClick}
            fullWidth={fullWidth}
            className={`${base} ${toneClass}`}
        >
            <span className="line-clamp-2 text-center">{children}</span>
        </Button>
    );
}
