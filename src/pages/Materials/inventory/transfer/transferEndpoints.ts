import {
    inventoryLocationTeamRoot,
    inventorySiteLabel,
    type InventoryLocation,
    type InventorySite,
    type InventoryStock,
} from "../../../../lib/inventoryApi";

/** 출발 조회 범위 또는 도착 실제 위치 */
export type TransferEndpoint =
    | { kind: "factory_all" }
    | { kind: "unlocated" }
    | { kind: "location"; locationId: string }
    | { kind: "team_scope"; teamId: string };

export type TransferEndpointOption = {
    value: string;
    label: string;
    endpoint: TransferEndpoint;
    /** 도착지로 선택 가능 (공장 전체·팀 범위 제외) */
    asDestination: boolean;
};

export function locationPathLabel(locations: InventoryLocation[], locationId: string): string {
    const byId = new Map(locations.map((l) => [l.id, l]));
    const parts: string[] = [];
    let cur: string | null = locationId;
    const seen = new Set<string>();
    while (cur && byId.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        const node: InventoryLocation = byId.get(cur)!;
        parts.unshift(node.name);
        cur = node.parentId;
    }
    return parts.join(" / ");
}

function descendantIds(locations: InventoryLocation[], rootId: string): Set<string> {
    const children = new Map<string | null, InventoryLocation[]>();
    for (const loc of locations) {
        const key = loc.parentId;
        const list = children.get(key) ?? [];
        list.push(loc);
        children.set(key, list);
    }
    const out = new Set<string>([rootId]);
    const stack = [rootId];
    while (stack.length) {
        const id = stack.pop()!;
        for (const child of children.get(id) ?? []) {
            if (!out.has(child.id)) {
                out.add(child.id);
                stack.push(child.id);
            }
        }
    }
    return out;
}

export function encodeTransferEndpoint(endpoint: TransferEndpoint): string {
    switch (endpoint.kind) {
        case "factory_all":
            return "factory_all";
        case "unlocated":
            return "unlocated";
        case "location":
            return `location:${endpoint.locationId}`;
        case "team_scope":
            return `team:${endpoint.teamId}`;
    }
}

export function decodeTransferEndpoint(value: string): TransferEndpoint | null {
    if (value === "factory_all") return { kind: "factory_all" };
    if (value === "unlocated") return { kind: "unlocated" };
    if (value.startsWith("location:")) {
        return { kind: "location", locationId: value.slice("location:".length) };
    }
    if (value.startsWith("team:")) {
        return { kind: "team_scope", teamId: value.slice("team:".length) };
    }
    return null;
}

export function buildTransferEndpointOptions(
    locations: InventoryLocation[]
): TransferEndpointOption[] {
    const options: TransferEndpointOption[] = [
        {
            value: "factory_all",
            label: `${inventorySiteLabel("factory")} 전체`,
            endpoint: { kind: "factory_all" },
            asDestination: false,
        },
        {
            value: "unlocated",
            label: `${inventorySiteLabel("factory")} / 위치 미지정`,
            endpoint: { kind: "unlocated" },
            asDestination: true,
        },
    ];

    const factoryLocs = locations
        .filter((l) => l.site === "factory")
        .slice()
        .sort((a, b) => locationPathLabel(locations, a.id).localeCompare(locationPathLabel(locations, b.id), "ko"));
    const factoryLabel = inventorySiteLabel("factory");
    for (const loc of factoryLocs) {
        const path = locationPathLabel(locations, loc.id);
        options.push({
            value: encodeTransferEndpoint({ kind: "location", locationId: loc.id }),
            label: path === factoryLabel || path.startsWith(`${factoryLabel} /`)
                ? path
                : `${factoryLabel} / ${path}`,
            endpoint: { kind: "location", locationId: loc.id },
            asDestination: true,
        });
    }

    const teamRoots = locations.filter((l) => l.site === "workteam" && !l.parentId);
    for (const root of teamRoots) {
        options.push({
            value: encodeTransferEndpoint({ kind: "team_scope", teamId: root.id }),
            label: root.name,
            endpoint: { kind: "team_scope", teamId: root.id },
            asDestination: true,
        });
        const under = locations
            .filter((l) => l.site === "workteam" && l.id !== root.id)
            .filter((l) => descendantIds(locations, root.id).has(l.id))
            .sort((a, b) =>
                locationPathLabel(locations, a.id).localeCompare(locationPathLabel(locations, b.id), "ko")
            );
        for (const loc of under) {
            options.push({
                value: encodeTransferEndpoint({ kind: "location", locationId: loc.id }),
                label: locationPathLabel(locations, loc.id),
                endpoint: { kind: "location", locationId: loc.id },
                asDestination: true,
            });
        }
    }

    return options;
}

export function endpointLabel(
    endpoint: TransferEndpoint | null,
    locations: InventoryLocation[]
): string {
    if (!endpoint) return "선택하세요";
    const options = buildTransferEndpointOptions(locations);
    const found = options.find((o) => encodeTransferEndpoint(o.endpoint) === encodeTransferEndpoint(endpoint));
    return found?.label ?? "선택하세요";
}

export function endpointSite(
    endpoint: TransferEndpoint,
    locations: InventoryLocation[]
): InventorySite {
    switch (endpoint.kind) {
        case "factory_all":
        case "unlocated":
            return "factory";
        case "location": {
            const loc = locations.find((l) => l.id === endpoint.locationId);
            return loc?.site ?? "factory";
        }
        case "team_scope":
            return "workteam";
    }
}

/** 출발 조회 범위에 재고 행이 포함되는지 */
export function stockMatchesFromEndpoint(
    stock: InventoryStock,
    itemSite: InventorySite,
    from: TransferEndpoint,
    locations: InventoryLocation[]
): boolean {
    const site = stock.locationSite ?? (stock.locationId
        ? locations.find((l) => l.id === stock.locationId)?.site
        : itemSite) ?? itemSite;

    switch (from.kind) {
        case "factory_all":
            return site === "factory";
        case "unlocated":
            return site === "factory" && stock.locationId == null;
        case "location":
            return stock.locationId === from.locationId;
        case "team_scope": {
            if (site !== "workteam" || !stock.locationId) return false;
            const root = inventoryLocationTeamRoot(locations, stock.locationId);
            return root === from.teamId;
        }
    }
}

export function resolveDestination(
    to: TransferEndpoint
): { locationId: string | null; scope: "location" | "unlocated" } | null {
    switch (to.kind) {
        case "unlocated":
            return { locationId: null, scope: "unlocated" };
        case "location":
        case "team_scope":
            return {
                locationId: to.kind === "location" ? to.locationId : to.teamId,
                scope: "location",
            };
        case "factory_all":
            return null;
    }
}

export function formatStockLocationLabel(
    stock: InventoryStock,
    itemSite: InventorySite,
    locations: InventoryLocation[]
): string {
    const site = stock.locationSite ?? itemSite;
    if (!stock.locationId) {
        return `${inventorySiteLabel(site)} / 위치 미지정`;
    }
    const path = locationPathLabel(locations, stock.locationId);
    const slot = stock.slotCode.trim();
    return slot ? `${path} · 슬롯 ${slot}` : path;
}

/** 바구니 라인의 stock 위치로부터 제출용 FROM 엔드포인트 유도 */
export function deriveFromEndpointFromLines(
    lines: Array<{ fromLocationId: string | null; fromSite: InventorySite }>,
    locations: InventoryLocation[]
): TransferEndpoint | null {
    if (!lines.length) return null;
    const sites = new Set(lines.map((l) => l.fromSite));
    if (sites.size !== 1) return null;
    const site = lines[0]!.fromSite;
    const locKeys = new Set(lines.map((l) => l.fromLocationId ?? "__null__"));
    if (locKeys.size === 1) {
        const only = lines[0]!.fromLocationId;
        if (only == null) return { kind: "unlocated" };
        return { kind: "location", locationId: only };
    }
    if (site === "factory") return { kind: "factory_all" };
    const teamId = inventoryLocationTeamRoot(locations, lines[0]!.fromLocationId);
    if (teamId) return { kind: "team_scope", teamId };
    return null;
}

/** 확인 모달 등에서 쓰는 출발지 요약 라벨 */
export function formatCartLinesFromLabel(
    lines: Array<{ fromLabel: string }>
): string {
    const unique = [...new Set(lines.map((l) => l.fromLabel).filter(Boolean))];
    if (unique.length === 0) return "—";
    if (unique.length === 1) return unique[0]!;
    return `${unique[0]} 외 ${unique.length - 1}곳`;
}
