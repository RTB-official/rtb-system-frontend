import { useEffect, useState } from "react";
import {
    PLAN_LINE_PITCH,
    WORK_HAZARDS,
    WORK_KINDS,
    WORK_PLACES,
    WORK_PROCESSES,
    WORK_REQUEST_FONT,
    WORK_REQUEST_VIEW,
    getCheckedOptions,
    layoutWorkRequest,
    loadWorkRequestPreview,
    type HanwhaWorkRequestValues,
} from "../../lib/hanwhaWorkRequestSheet";

/** 내방 작업신청서 미리보기. 바탕 위에 엑셀과 같은 글자와 선택 표시를 그린다. */
export default function HanwhaWorkRequestPreview({ values }: { values: HanwhaWorkRequestValues }) {
    const [background, setBackground] = useState("");
    const { x, y, width, height } = WORK_REQUEST_VIEW;
    const checked = new Set(getCheckedOptions(values).map(({ shapeId }) => shapeId));

    useEffect(() => {
        let cancelled = false;
        loadWorkRequestPreview()
            .then((loaded) => {
                if (!cancelled) setBackground(loaded);
            })
            .catch((err) => console.error("미리보기 불러오기 실패:", err));
        return () => {
            cancelled = true;
        };
    }, []);

    return (
        <div className="overflow-x-auto">
            <svg
                viewBox={`${x} ${y} ${width} ${height}`}
                className="block w-full min-w-[640px] max-w-[960px] border border-gray-200 bg-white shadow-sm"
                role="img"
                aria-label="내방 작업신청서 미리보기"
                fontFamily={WORK_REQUEST_FONT}
            >
                {/* 저장소에 든 양식 그림이다 (사용자가 넣은 내용이 아니다) */}
                <g dangerouslySetInnerHTML={{ __html: background }} />
                {layoutWorkRequest(values).map(({ cell, lines, size, align, ...at }) =>
                    lines.map((line, index) => (
                        <text
                            key={`${cell}-${index}`}
                            x={at.x}
                            y={at.y + index * PLAN_LINE_PITCH}
                            fontSize={size}
                            fontWeight="bold"
                            textAnchor={align === "center" ? "middle" : "start"}
                            style={{ whiteSpace: "pre" }}
                        >
                            {line}
                        </text>
                    ))
                )}
                {[...WORK_PLACES, ...WORK_KINDS, ...WORK_PROCESSES].map((option) => (
                    <g key={option.shapeId}>
                        <circle cx={option.x} cy={option.y} r={3.9} fill="#fff" stroke="#333" strokeWidth={0.5} />
                        {checked.has(option.shapeId) ? (
                            <circle cx={option.x} cy={option.y} r={2.3} />
                        ) : null}
                    </g>
                ))}
                {WORK_HAZARDS.map((option) => (
                    <g key={option.shapeId} stroke="#333" fill="none">
                        <rect
                            x={option.x - 3.9}
                            y={option.y - 3.9}
                            width={7.8}
                            height={7.8}
                            fill="#fff"
                            strokeWidth={0.5}
                        />
                        {checked.has(option.shapeId) ? (
                            <path
                                d={`M${option.x - 2} ${option.y}l1.5 1.7l2.6 -3.6`}
                                strokeWidth={0.8}
                            />
                        ) : null}
                    </g>
                ))}
            </svg>
        </div>
    );
}
