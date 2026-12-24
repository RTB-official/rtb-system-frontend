import { useRef, useState } from "react";
import { MAX_RISK_IMAGES, createRiskImage, type RiskImage } from "../../lib/riskBody";
import Button from "../common/Button";
import { IconClose, IconImage } from "../icons/Icons";
import { useToast } from "../ui/ToastProvider";

type RiskDrawingFieldProps = {
    images: RiskImage[];
    /** 그림을 읽는 동안 다른 내용이 바뀔 수 있어 지금 값을 받아 고친다 */
    onChange: (change: (images: RiskImage[]) => RiskImage[]) => void;
};

/** 개략도: 그림 여러 장. 위에서부터 차례로 들어간다 */
export default function RiskDrawingField({ images, onChange }: RiskDrawingFieldProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [loading, setLoading] = useState(false);
    const { showError } = useToast();

    const handleFiles = async (files: File[]) => {
        if (files.length === 0) return;
        setLoading(true);
        const results = await Promise.allSettled(files.map(createRiskImage));
        const loaded = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
        onChange((current) => [...current, ...loaded].slice(0, MAX_RISK_IMAGES));
        setLoading(false);
        if (loaded.length < files.length) {
            showError("열 수 없는 이미지가 있습니다. PNG나 JPG 파일을 선택하세요.");
        } else if (images.length + loaded.length > MAX_RISK_IMAGES) {
            showError(`개략도는 ${MAX_RISK_IMAGES}장까지 넣을 수 있습니다.`);
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-gray-700">개략도</span>
            {images.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                    {images.map((image, index) => (
                        <li
                            key={image.id}
                            className="relative h-28 w-28 overflow-hidden rounded-lg border border-gray-200 bg-gray-50"
                        >
                            <img
                                src={image.src}
                                alt={`개략도 ${index + 1}`}
                                className="h-full w-full object-contain"
                            />
                            <button
                                type="button"
                                aria-label={`개략도 ${index + 1} 삭제`}
                                title="삭제"
                                onClick={() =>
                                    onChange((current) => current.filter(({ id }) => id !== image.id))
                                }
                                className="absolute right-1 top-1 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-gray-900/70 text-white outline-none hover:bg-red-600 focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                                <IconClose className="h-4 w-4" />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}
            <input
                ref={inputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(event) => {
                    const files = [...(event.target.files ?? [])];
                    // 같은 파일을 다시 골라도 불러오도록 비운다
                    event.target.value = "";
                    void handleFiles(files);
                }}
            />
            <Button
                type="button"
                variant="outline"
                className="w-max"
                icon={<IconImage className="h-4 w-4" />}
                loading={loading}
                disabled={loading || images.length >= MAX_RISK_IMAGES}
                onClick={() => inputRef.current?.click()}
            >
                이미지 추가
            </Button>
        </div>
    );
}
