// 새로 올린 영수증 사진을 올리는 순간부터 한 장씩 미리 읽어 둔다. 「영수증 읽기」를 누르면 읽어 둔 결과를 바로 쓴다.
import { useEffect, useRef } from "react";
import { readReceipt, type ReceiptOcrItem } from "../lib/receiptOcrApi";

/** 저장된 영수증은 fileUrl, 새로 올린 것은 file 을 읽는다 */
export type ReadableReceipt = { id: number | string; file?: File; fileUrl?: string; isExisting?: boolean };

type ReceiptRead = { controller: AbortController; promise: Promise<ReceiptOcrItem[]> };

/** 저장된 영수증은 이미 지출내역에 들어간 것이 많아 미리 읽지 않는다 */
const canReadAhead = (file: ReadableReceipt) => !file.isExisting && !!file.file?.type.startsWith("image/");

/**
 * @param files 화면에 보이는 순서대로의 영수증
 * @param currentId 지금 보고 있는 영수증. 이것과 그다음 것부터 읽는다
 */
export function useReceiptReads(files: ReadableReceipt[], currentId: number | string | undefined, isEnabled: boolean) {
    const readsRef = useRef(new Map<number | string, ReceiptRead>());
    const triedRef = useRef(new Set<number | string>());
    const isBusyRef = useRef(false);
    const isMountedRef = useRef(false);
    const latestRef = useRef({ files, currentId, isEnabled });
    latestRef.current = { files, currentId, isEnabled };

    // 같은 사진은 한 번만 읽고 결과를 다시 쓴다. 실패한 것은 남기지 않아 버튼을 누르면 새로 읽는다
    const startRead = (file: ReadableReceipt): Promise<ReceiptOcrItem[]> | null => {
        const started = readsRef.current.get(file.id);
        if (started) return started.promise;
        const source = file.isExisting ? file.fileUrl : file.file;
        if (!source) return null;

        const controller = new AbortController();
        const promise = readReceipt(source, controller);
        readsRef.current.set(file.id, { controller, promise });
        promise.catch(() => {
            if (readsRef.current.get(file.id)?.promise === promise) readsRef.current.delete(file.id);
        });
        return promise;
    };

    const findNext = (): ReadableReceipt | undefined => {
        const latest = latestRef.current;
        if (!isMountedRef.current || !latest.isEnabled) return undefined;
        const from = Math.max(0, latest.files.findIndex((file) => file.id === latest.currentId));
        return [...latest.files.slice(from), ...latest.files.slice(0, from)].find(
            (file) => canReadAhead(file) && !readsRef.current.has(file.id) && !triedRef.current.has(file.id)
        );
    };

    const readAhead = async () => {
        if (isBusyRef.current) return;
        isBusyRef.current = true;
        for (let file = findNext(); file; file = findNext()) {
            triedRef.current.add(file.id);
            await startRead(file)?.catch(() => undefined);
        }
        isBusyRef.current = false;
    };

    // 화면을 떠나면 읽던 것을 모두 멈춘다
    useEffect(() => {
        const reads = readsRef.current;
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            reads.forEach(({ controller }) => controller.abort());
            reads.clear();
        };
    }, []);

    // 지운 사진은 멈추고, 새로 올린 사진은 읽기 시작한다
    useEffect(() => {
        const ids = new Set(files.map((file) => file.id));
        readsRef.current.forEach(({ controller }, id) => {
            if (ids.has(id)) return;
            controller.abort();
            readsRef.current.delete(id);
        });
        void readAhead();
    }, [files, isEnabled]);

    return startRead;
}
