import {
    DndContext,
    KeyboardSensor,
    PointerSensor,
    closestCenter,
    useSensor,
    useSensors,
    type Announcements,
    type DragEndEvent,
} from "@dnd-kit/core";
import {
    SortableContext,
    arrayMove,
    sortableKeyboardCoordinates,
    useSortable,
    verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import type { ReactNode } from "react";

type SortableListProps<T extends { id: string }> = {
    items: T[];
    /** 무엇의 순서인지. 손잡이 이름에 쓴다 */
    label: string;
    onReorder: (items: T[]) => void;
    className?: string;
    /** handle 은 끌어서 옮기는 손잡이 */
    children: (item: T, index: number, handle: ReactNode) => ReactNode;
};

/** 손잡이를 끌거나(마우스 · 손가락) 키보드로 순서를 바꾸는 목록 */
export default function SortableList<T extends { id: string }>({
    items,
    label,
    onReorder,
    className = "",
    children,
}: SortableListProps<T>) {
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    );
    const positionOf = (id: string | number) => items.findIndex((item) => item.id === id);
    const announce = (id: string | number, state: string) =>
        `${label} ${positionOf(id) + 1}번 ${state}`;
    const announcements: Announcements = {
        onDragStart: ({ active }) => announce(active.id, "이동 시작"),
        onDragOver: ({ over }) => (over ? `${positionOf(over.id) + 1}번 자리` : undefined),
        onDragEnd: ({ over }) => (over ? `${positionOf(over.id) + 1}번 자리로 이동` : "이동 취소"),
        onDragCancel: () => "이동 취소",
    };

    const handleDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return;
        const from = positionOf(active.id);
        const to = positionOf(over.id);
        if (from >= 0 && to >= 0) onReorder(arrayMove(items, from, to));
    };

    return (
        <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            accessibility={{
                announcements,
                screenReaderInstructions: {
                    draggable: "스페이스로 들고 위아래 화살표로 옮긴 뒤 스페이스로 놓습니다.",
                },
            }}
            onDragEnd={handleDragEnd}
        >
            <SortableContext items={items} strategy={verticalListSortingStrategy}>
                {items.length > 0 ? (
                    <ul className={className}>
                        {items.map((item, index) => (
                            <SortableRow key={item.id} id={item.id} label={`${label} ${index + 1}`}>
                                {(handle) => children(item, index, handle)}
                            </SortableRow>
                        ))}
                    </ul>
                ) : null}
            </SortableContext>
        </DndContext>
    );
}

function SortableRow({
    id,
    label,
    children,
}: {
    id: string;
    label: string;
    children: (handle: ReactNode) => ReactNode;
}) {
    const {
        attributes,
        listeners,
        setNodeRef,
        setActivatorNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id });
    const handle = (
        <button
            ref={setActivatorNodeRef}
            type="button"
            {...attributes}
            {...listeners}
            aria-label={`${label} 순서 바꾸기`}
            className="flex h-9 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-gray-400 outline-none hover:bg-gray-100 hover:text-gray-600 focus-visible:ring-2 focus-visible:ring-blue-500 active:cursor-grabbing"
        >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
                <circle cx="9" cy="6" r="1.6" />
                <circle cx="15" cy="6" r="1.6" />
                <circle cx="9" cy="12" r="1.6" />
                <circle cx="15" cy="12" r="1.6" />
                <circle cx="9" cy="18" r="1.6" />
                <circle cx="15" cy="18" r="1.6" />
            </svg>
        </button>
    );
    return (
        <li
            ref={setNodeRef}
            // 위아래로만 움직인다. 크기가 다른 줄과 바뀔 때도 늘어나지 않게 scale 은 쓰지 않는다
            style={{
                transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined,
                transition,
            }}
            className={isDragging ? "relative z-10 opacity-80 shadow-lg" : ""}
        >
            {children(handle)}
        </li>
    );
}
