import { useEffect, useRef, useState } from "react";
import {
    refreshSignedStorageUrl,
    requestSignedStorageUrl,
    storagePathFromSignedUrl,
} from "../../../lib/inventoryApi";

interface InventorySignedImageProps {
    src: string | null | undefined;
    /** 있으면 onError 재서명에 사용. 없으면 URL에서 path 추출 시도 */
    storagePath?: string | null;
    alt?: string;
    className?: string;
    loading?: "lazy" | "eager";
    /** 재서명 복구도 실패한 뒤 호출 */
    onLoadError?: () => void;
}

/**
 * 주소(url)가 있으면 그대로, 없고 저장 경로만 있으면 보기 주소를 받아 온다.
 * 사진 부품을 못 쓰는 곳(편집용 사진 칸)에서 쓴다. loading 동안은 「사진 없음」으로 보이면 안 된다.
 */
export function useSignedInventoryUrl(
    url: string | null | undefined,
    storagePath: string | null | undefined
): { url: string | null; loading: boolean } {
    const [signed, setSigned] = useState<{ path: string; url: string | null } | null>(null);
    const needsSign = !url && !!storagePath;

    useEffect(() => {
        if (!needsSign || !storagePath) return;
        let cancelled = false;
        void requestSignedStorageUrl(storagePath).then((next) => {
            if (!cancelled) setSigned({ path: storagePath, url: next });
        });
        return () => {
            cancelled = true;
        };
    }, [needsSign, storagePath]);

    if (url) return { url, loading: false };
    if (!storagePath) return { url: null, loading: false };
    if (signed?.path === storagePath) return { url: signed.url, loading: false };
    return { url: null, loading: true };
}

/**
 * 서명 URL 이미지가 간헐적으로 깨질 때 캐시 무효화 후 1~2회 재발급해 복구한다.
 */
export default function InventorySignedImage({
    src,
    storagePath = null,
    alt = "",
    className = "",
    loading = "lazy",
    onLoadError,
}: InventorySignedImageProps) {
    const [currentSrc, setCurrentSrc] = useState<string | null>(src ?? null);
    const [hidden, setHidden] = useState(false);
    const retriesRef = useRef(0);
    const resigningRef = useRef(false);
    const onLoadErrorRef = useRef(onLoadError);
    onLoadErrorRef.current = onLoadError;

    const fail = () => {
        setHidden(true);
        onLoadErrorRef.current?.();
    };

    const placeholderRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        setCurrentSrc(src ?? null);
        setHidden(false);
        retriesRef.current = 0;
        resigningRef.current = false;
        if (src || !storagePath) return;

        // 주소가 없으면 화면에 보일 때 받는다(보이는 사진끼리 모아서 한 번에 요청)
        let cancelled = false;
        const load = () => {
            resigningRef.current = true;
            void requestSignedStorageUrl(storagePath)
                .then((next) => {
                    if (cancelled) return;
                    if (next) setCurrentSrc(next);
                    else fail();
                })
                .catch(() => {
                    if (!cancelled) fail();
                })
                .finally(() => {
                    resigningRef.current = false;
                });
        };
        const el = placeholderRef.current;
        if (!el || typeof IntersectionObserver === "undefined") {
            load();
            return () => {
                cancelled = true;
            };
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (!entries.some((entry) => entry.isIntersecting)) return;
                observer.disconnect();
                load();
            },
            { rootMargin: "200px" }
        );
        observer.observe(el);
        return () => {
            cancelled = true;
            observer.disconnect();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- fail 은 ref 로만 부모 콜백을 부른다
    }, [src, storagePath]);

    if (hidden) return null;
    if (!currentSrc) {
        // 받기 전 자리: 사진과 같은 크기로 두어야 보이는지 잴 수 있고, 사진이 들어올 때 밀리지 않는다
        return storagePath ? (
            <span
                ref={placeholderRef}
                aria-hidden
                className={`block ${className}`}
            />
        ) : null;
    }

    return (
        <img
            src={currentSrc}
            alt={alt}
            loading={loading}
            decoding="async"
            className={className}
            onError={() => {
                if (resigningRef.current || retriesRef.current >= 2) {
                    fail();
                    return;
                }
                const path =
                    storagePath || storagePathFromSignedUrl(currentSrc);
                if (!path) {
                    fail();
                    return;
                }
                resigningRef.current = true;
                retriesRef.current += 1;
                void refreshSignedStorageUrl(path)
                    .then((next) => {
                        if (next && next !== currentSrc) {
                            setCurrentSrc(next);
                        } else {
                            fail();
                        }
                    })
                    .catch(() => fail())
                    .finally(() => {
                        resigningRef.current = false;
                    });
            }}
        />
    );
}
