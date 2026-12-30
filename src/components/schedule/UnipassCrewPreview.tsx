import type { CrewInfo } from "../../lib/unipassCrew";
import { CREW_COLUMNS, getCrewCells } from "../../lib/unipassCrewXlsx";

/** 받은 양식 1~3행의 안내 문구 */
const NOTICE = [
    "1. 승선신고서 승선자명단 엑셀서식입니다.",
    "2. 이 문구는 삭제하지 마십시오. (데이터는 5행부터 처리됩니다.)",
    "3. 승선구분 항목은 (내국인 :1 외국인 2)의 값으로 입력하시오",
    "4. 승선구분 항목이 내국인의 경우 생년월일을 외국인의 경우 여권번호를 입력하십시오.",
];
const NOTICE_ROWS = [30, 26, 65];
const ROW_HEIGHT = 22;
/** 엑셀 창의 열 글자 · 행 번호 자리 */
const RULER = { width: 40, height: 22 };
const MIN_ROWS = 12;

const COLUMNS = CREW_COLUMNS.map((column, index) => ({
    ...column,
    x: RULER.width + CREW_COLUMNS.slice(0, index).reduce((sum, { width }) => sum + width, 0),
}));
const WIDTH = CREW_COLUMNS.reduce((sum, { width }) => sum + width, RULER.width);
const HEADER_Y = NOTICE_ROWS.reduce((sum, height) => sum + height, RULER.height);
const BODY_Y = HEADER_Y + ROW_HEIGHT;

type UnipassCrewPreviewProps = {
    crew: { key: string; crew: CrewInfo }[];
    selectedKey: string;
    onSelect: (key: string) => void;
};

/** 승선신고서 미리보기. 내려받는 엑셀 시트를 그대로 그린다. 줄을 누르면 그 사람을 고친다. */
export default function UnipassCrewPreview({ crew, selectedKey, onSelect }: UnipassCrewPreviewProps) {
    const rowCount = Math.max(MIN_ROWS, crew.length + 2);
    const height = BODY_Y + rowCount * ROW_HEIGHT;
    const rulerRows = [
        ...NOTICE_ROWS.map((rowHeight, index) => ({
            y: NOTICE_ROWS.slice(0, index).reduce((sum, value) => sum + value, RULER.height),
            height: rowHeight,
        })),
        ...Array.from({ length: rowCount + 1 }, (_, index) => ({
            y: HEADER_Y + index * ROW_HEIGHT,
            height: ROW_HEIGHT,
        })),
    ];

    return (
        <div className="min-w-0 overflow-x-auto border border-gray-200 bg-white shadow-sm">
            <svg
                viewBox={`0 0 ${WIDTH} ${height}`}
                className="block w-full min-w-[1300px]"
                role="group"
                aria-label="승선신고서 미리보기"
                fontFamily="'Malgun Gothic', '맑은 고딕', sans-serif"
                fontSize={14.67}
            >
                {/* 눈금선 */}
                <g stroke="#e1e1e1">
                    {COLUMNS.map(({ key, x, width }) => (
                        <line key={key} x1={x + width} x2={x + width} y1={BODY_Y} y2={height} />
                    ))}
                    {Array.from({ length: rowCount }, (_, index) => {
                        const y = BODY_Y + (index + 1) * ROW_HEIGHT;
                        return <line key={index} x1={RULER.width} x2={WIDTH} y1={y} y2={y} />;
                    })}
                </g>

                {/* 열 글자 · 행 번호 */}
                <g fill="#f0f0f0" stroke="#d0d0d0">
                    <rect width={RULER.width} height={RULER.height} />
                    {COLUMNS.map(({ key, x, width }) => (
                        <rect key={key} x={x} width={width} height={RULER.height} />
                    ))}
                    {rulerRows.map((ruler) => (
                        <rect key={ruler.y} width={RULER.width} {...ruler} />
                    ))}
                </g>
                <g fill="#555" fontSize={13} textAnchor="middle">
                    {COLUMNS.map(({ key, x, width }) => (
                        <text key={key} x={x + width / 2} y={16}>
                            {key}
                        </text>
                    ))}
                    {rulerRows.map((ruler, index) => (
                        <text key={ruler.y} x={RULER.width / 2} y={ruler.y + ruler.height / 2 + 5}>
                            {index + 1}
                        </text>
                    ))}
                </g>

                {/* 안내 문구 */}
                <rect
                    x={RULER.width}
                    y={RULER.height}
                    width={WIDTH - RULER.width}
                    height={HEADER_Y - RULER.height}
                    fill="#eeece1"
                    stroke="#000"
                    strokeWidth={2}
                />
                {NOTICE.map((line, index) => (
                    <text key={line} x={RULER.width + 4} y={RULER.height + 17 + index * ROW_HEIGHT}>
                        {line}
                    </text>
                ))}
                <text x={RULER.width + 4} y={RULER.height + 17 + NOTICE.length * ROW_HEIGHT}>
                    5.{" "}
                    <tspan fill="#f00" fontWeight="bold">
                        *
                    </tspan>{" "}
                    표시가 있는 항목은 필수 입력 항목입니다.
                </text>

                {/* 제목 줄 */}
                {COLUMNS.map(({ key, x, width, title, required }) => (
                    <g key={key}>
                        <rect
                            x={x}
                            y={HEADER_Y}
                            width={width}
                            height={ROW_HEIGHT}
                            fill="#ddd9c4"
                            stroke="#000"
                        />
                        <text x={x + width / 2} y={HEADER_Y + 16} textAnchor="middle">
                            {title}
                            {required ? <tspan fill="#f00">*</tspan> : null}
                        </text>
                    </g>
                ))}

                {/* 승선자 */}
                {crew.map(({ key, crew: person }, index) => {
                    const y = BODY_Y + index * ROW_HEIGHT;
                    const cells = getCrewCells(person);
                    return (
                        <g key={key} className="cursor-pointer" onClick={() => onSelect(key)}>
                            <rect
                                x={RULER.width}
                                y={y}
                                width={WIDTH - RULER.width}
                                height={ROW_HEIGHT}
                                fill={key === selectedKey ? "#2563eb" : "transparent"}
                                fillOpacity={0.12}
                            />
                            {COLUMNS.map((column, columnIndex) => {
                                const text = cells[column.key];
                                if (!text) return null;
                                // 엑셀처럼 옆 칸이 비어 있으면 그 칸까지 이어서 보인다
                                const next = COLUMNS[columnIndex + 1];
                                const width =
                                    column.width + (next && !cells[next.key] ? next.width : 0);
                                return (
                                    <svg
                                        key={column.key}
                                        x={column.x}
                                        y={y}
                                        width={column.centered ? column.width : width}
                                        height={ROW_HEIGHT}
                                    >
                                        <text
                                            x={column.centered ? column.width / 2 : 3}
                                            y={16}
                                            textAnchor={column.centered ? "middle" : "start"}
                                        >
                                            {text}
                                        </text>
                                    </svg>
                                );
                            })}
                        </g>
                    );
                })}
            </svg>
        </div>
    );
}
