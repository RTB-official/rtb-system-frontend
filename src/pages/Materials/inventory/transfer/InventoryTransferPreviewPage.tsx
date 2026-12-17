/**
 * DEV 전용: 실제 MaterialStatusPage + fixture/mock RPC 주입 라우트.
 * 축약 UI·테스트 전환 버튼·안내 배너 없음.
 */
import { StrictMode, useLayoutEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import MaterialStatusPage from "../../MaterialStatusPage";
import {
    buildInventoryTransferFixture,
    FIXTURE_IDS,
} from "./inventoryTransferFixture";

export default function InventoryTransferPreviewPage() {
    const [ready, setReady] = useState(false);

    useLayoutEffect(() => {
        if (!import.meta.env.DEV) return;
        window.__RTB_INVENTORY_FIXTURE__ = buildInventoryTransferFixture();
        window.__RTB_INVENTORY_RPC_MOCK__ = {
            confirm: async () => ({
                transferId: "fix-transfer-ok",
                transferNo: "TR-20261217-001",
                confirmedAt: new Date().toISOString(),
                lineCount: 3,
                affectedItemIds: [
                    FIXTURE_IDS.torque,
                    FIXTURE_IDS.spanner17,
                    FIXTURE_IDS.spanner24,
                ],
                replayed: false,
            }),
            returnTransfer: async () => ({
                transferId: "fix-return-ok",
                transferNo: "TR-20261217-002",
                confirmedAt: new Date().toISOString(),
                lineCount: 1,
                affectedItemIds: [FIXTURE_IDS.torque],
                replayed: false,
            }),
        };
        setReady(true);
        return () => {
            delete window.__RTB_INVENTORY_FIXTURE__;
            delete window.__RTB_INVENTORY_RPC_MOCK__;
        };
    }, []);

    if (!import.meta.env.DEV) {
        return <Navigate to="/materials/status/factory" replace />;
    }
    if (!ready) return null;

    return (
        <Routes>
            <Route index element={<Navigate to="factory" replace />} />
            <Route path=":site" element={<StrictMode><MaterialStatusPage /></StrictMode>} />
        </Routes>
    );
}
