const RETRY_DELAY_MS = 1000;

/** 화면 파일을 받지 못하면(통신이 잠깐 끊긴 경우) 조금 기다렸다 한 번만 다시 받는다 */
export async function importWithRetry<T>(load: () => Promise<T>): Promise<T> {
    try {
        return await load();
    } catch {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        return load();
    }
}

/** 화면 파일을 받지 못해서 난 오류인가 (순서대로 크롬 · 파이어폭스 · 사파리 둘 · 스타일 파일) */
export function isImportFailure(message: string): boolean {
    return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|is not a valid JavaScript MIME type|Unable to preload CSS/i.test(
        message
    );
}
