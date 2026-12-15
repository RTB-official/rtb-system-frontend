import { useEffect, useRef, useState } from "react";
import {
    refreshSignedStorageUrl,
    storagePathFromSignedUrl,
} from "../../../lib/inventoryApi";

interface InventorySignedImageProps {
    src: string | null | undefined;
    /** 있으면 onError 재서명에 사용. 없으면 URL에서 path 추출 시도 */
    storagePath?: string | null;
    alt?: string;
    className?: string;
    loading?: "lazy" | "eager";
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
}: InventorySignedImageProps) {
    const [currentSrc, setCurrentSrc] = useState<string | null>(src ?? null);
    const [hidden, setHidden] = useState(false);
    const retriesRef = useRef(0);
    const resigningRef = useRef(false);

    useEffect(() => {
        setCurrentSrc(src ?? null);
        setHidden(false);
        retriesRef.current = 0;
        resigningRef.current = false;
        // 서명만 실패한 경우 path로 즉시 재발급
        if (!src && storagePath) {
            resigningRef.current = true;
            void refreshSignedStorageUrl(storagePath)
                .then((next) => {
                    if (next) setCurrentSrc(next);
                })
                .finally(() => {
                    resigningRef.current = false;
                });
        }
    }, [src, storagePath]);

    if (!currentSrc || hidden) return null;

    return (
        <img
            src={currentSrc}
            alt={alt}
            loading={loading}
            decoding="async"
            className={className}
            onError={() => {
                if (resigningRef.current || retriesRef.current >= 2) {
                    setHidden(true);
                    return;
                }
                const path =
                    storagePath || storagePathFromSignedUrl(currentSrc);
                if (!path) {
                    setHidden(true);
                    return;
                }
                resigningRef.current = true;
                retriesRef.current += 1;
                void refreshSignedStorageUrl(path)
                    .then((next) => {
                        if (next && next !== currentSrc) {
                            setCurrentSrc(next);
                        } else {
                            setHidden(true);
                        }
                    })
                    .catch(() => setHidden(true))
                    .finally(() => {
                        resigningRef.current = false;
                    });
            }}
        />
    );
}
