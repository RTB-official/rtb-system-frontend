/**
 * 차량 관리 페이지 로딩 스켈레톤 컴포넌트
 */
export default function VehiclesSkeleton() {
    return (
        <>
            <div className="md:hidden">
                {Array.from({ length: 5 }).map((_, index) => (
                    <div
                        key={index}
                        className="flex items-start gap-3 border-b border-gray-100 py-3"
                    >
                        <div className="w-[100px] shrink-0">
                            <div className="h-[60px] w-full animate-pulse rounded-md bg-gray-100" />
                            <div className="mx-auto mt-1 h-4 w-12 animate-pulse rounded bg-gray-100" />
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="h-5 w-36 animate-pulse rounded bg-gray-200" />
                            <div className="mt-2 h-4 w-28 animate-pulse rounded bg-gray-100" />
                            <div className="mt-2 h-4 w-32 animate-pulse rounded bg-gray-100" />
                        </div>
                    </div>
                ))}
            </div>
            <div className="hidden h-full grid-cols-1 gap-4 md:grid md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 xl:grid-rows-2">
                {Array.from({ length: 8 }).map((_, index) => (
                    <div
                        key={index}
                        className="flex h-full min-h-[280px] flex-col overflow-hidden rounded-2xl border border-gray-100 bg-white"
                    >
                        <div className="aspect-[2/1] w-full animate-pulse bg-gray-100" />
                        <div className="px-3 pb-3">
                            <div className="mt-3 h-6 w-32 animate-pulse rounded bg-gray-200" />
                            <div className="mt-3 h-4 w-24 animate-pulse rounded bg-gray-100" />
                            <div className="mt-2 h-4 w-36 animate-pulse rounded bg-gray-100" />
                            <div className="mt-3 h-4 w-40 animate-pulse rounded bg-gray-100" />
                        </div>
                    </div>
                ))}
            </div>
        </>
    );
}
