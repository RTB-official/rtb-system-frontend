/**
 * html2canvas 1.x는 Tailwind v4 등의 `oklch()` 색상을 파싱하지 못해 예외가 난다.
 * 클론 iframe 문서에서 문제가 되는 스타일시트를 제거한 뒤,
 * 원본 요소의 계산된 스타일을 클론에 인라인으로 옮긴다.
 */

const MODERN_COLOR_FN = /\b(oklch|oklab|lch|lab|color-mix|color)\(/i;
const resolvedColorCache = new Map<string, string>();
let colorProbeCtx: CanvasRenderingContext2D | null = null;

/**
 * 색 하나를 캔버스에 한 점 찍어 실제 sRGB 값으로 읽는다.
 * (요즘 크롬은 getComputedStyle 이 oklch 를 그대로 돌려줘서 계산 스타일로는 바뀌지 않는다)
 */
function colorToRgb(color: string): string {
    const cached = resolvedColorCache.get(color);
    if (cached) return cached;
    if (!colorProbeCtx) {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        colorProbeCtx = canvas.getContext("2d", { willReadFrequently: true });
    }
    let out = "rgba(0, 0, 0, 0)";
    if (colorProbeCtx) {
        colorProbeCtx.clearRect(0, 0, 1, 1);
        colorProbeCtx.fillStyle = "#000";
        colorProbeCtx.fillStyle = color;
        colorProbeCtx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = colorProbeCtx.getImageData(0, 0, 1, 1).data;
        out = a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
    }
    resolvedColorCache.set(color, out);
    return out;
}

/** 값 안의 oklch() · color-mix() 같은 색 함수를 괄호 짝을 맞춰 찾아 rgb() 로 바꾼다 */
function resolveOklchLikeValue(value: string): string {
    if (!MODERN_COLOR_FN.test(value)) return value;
    let result = "";
    let i = 0;
    while (i < value.length) {
        const rest = value.slice(i);
        const m = rest.match(MODERN_COLOR_FN);
        if (!m || m.index === undefined) {
            result += rest;
            break;
        }
        const fnStart = i + m.index;
        result += value.slice(i, fnStart);
        let depth = 0;
        let j = fnStart + m[0].length - 1;
        for (; j < value.length; j++) {
            if (value[j] === "(") depth++;
            else if (value[j] === ")") {
                depth--;
                if (depth === 0) break;
            }
        }
        result += colorToRgb(value.slice(fnStart, j + 1));
        i = j + 1;
    }
    return result;
}

function copyComputedStylesToClone(source: Element, target: Element) {
    const cs = window.getComputedStyle(source);
    const targetStyle = (target as HTMLElement | SVGElement).style;
    if (!targetStyle) return;

    for (let i = 0; i < cs.length; i++) {
        const prop = cs.item(i);
        if (!prop) continue;
        try {
            let val = cs.getPropertyValue(prop);
            val = resolveOklchLikeValue(val);
            const pri = cs.getPropertyPriority(prop);
            targetStyle.setProperty(prop, val, pri);
        } catch {
            /* 일부 읽기 전용/무효 조합 무시 */
        }
    }
}

/** 클론 문서에서 Tailwind/Vite 등 oklch 기반 시트 제거 */
export function stripOklchStylesheetsFromClone(clonedDoc: Document) {
    clonedDoc.querySelectorAll('link[rel="stylesheet"]').forEach((el) => {
        el.parentNode?.removeChild(el);
    });
    clonedDoc.querySelectorAll("style").forEach((el) => {
        const text = (el.textContent ?? "").toLowerCase();
        if (MODERN_COLOR_FN.test(text)) {
            el.parentNode?.removeChild(el);
        }
    });
}

/**
 * html2canvas는 onclone 이후에도 parseBackgroundColor에서
 * getComputedStyle(clonedDoc.documentElement|body).backgroundColor 를 항상 parseColor로 넘긴다.
 * Tailwind v4 등으로 여기가 oklch면 예외가 나므로, 클론 루트에 안전한 배경을 강제한다.
 */
export function sanitizeCloneDocumentRootForHtml2Canvas(clonedDoc: Document) {
    const html = clonedDoc.documentElement;
    const body = clonedDoc.body;
    if (html) {
        html.style.setProperty("background-color", "#ffffff", "important");
        html.style.setProperty("color", "#1b1d22", "important");
    }
    if (body) {
        body.style.setProperty("background-color", "#ffffff", "important");
        body.style.setProperty("color", "#1b1d22", "important");
    }
}

/** 원본 서브트리와 클론 서브트리를 같은 순서로 순회하며 계산 스타일 인라인 복사 */
export function inlineComputedStylesFromOriginalSubtree(
    originalRoot: HTMLElement,
    clonedRoot: HTMLElement
) {
    const origList: Element[] = [originalRoot];
    originalRoot.querySelectorAll("*").forEach((n) => origList.push(n));

    const cloneList: Element[] = [clonedRoot];
    clonedRoot.querySelectorAll("*").forEach((n) => cloneList.push(n));

    const n = Math.min(origList.length, cloneList.length);
    for (let i = 0; i < n; i++) {
        copyComputedStylesToClone(origList[i], cloneList[i]);
    }
}

/** 원본 문서의 @font-face 만 모은다(스타일시트를 지우면 글꼴 선언도 같이 사라지므로) */
function collectFontFaceCss(): string {
    const out: string[] = [];
    const walk = (rules: CSSRuleList) => {
        for (const rule of Array.from(rules)) {
            if (rule instanceof CSSFontFaceRule) out.push(rule.cssText);
            else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
                walk((rule as CSSGroupingRule).cssRules);
            }
        }
    };
    for (const sheet of Array.from(document.styleSheets)) {
        try {
            walk(sheet.cssRules);
        } catch {
            /* 다른 출처 시트는 읽을 수 없다 */
        }
    }
    // 복제 iframe 에서도 같은 파일을 찾도록 "/fonts/..." 를 전체 주소로
    return out.join("\n").replace(/url\((["']?)\/(?!\/)/g, `url($1${window.location.origin}/`);
}

/**
 * 복제 문서를 html2canvas 가 그릴 수 있게 만든다. onclone 에서 결과(Promise)를 그대로 돌려줄 것.
 * 글꼴을 다시 넣지 않으면 복제본은 대체 글꼴로 자리를 잡고 캔버스는 원래 글꼴로 찍어서 글자 사이가 벌어진다.
 */
export async function prepareReportPdfHtml2CanvasClone(
    clonedDoc: Document,
    clonedSheet: HTMLElement,
    originalSheet: HTMLElement
): Promise<void> {
    stripOklchStylesheetsFromClone(clonedDoc);
    sanitizeCloneDocumentRootForHtml2Canvas(clonedDoc);
    inlineComputedStylesFromOriginalSubtree(originalSheet, clonedSheet);
    const fontCss = collectFontFaceCss();
    if (fontCss) {
        const style = clonedDoc.createElement("style");
        style.textContent = fontCss;
        clonedDoc.head.appendChild(style);
        clonedSheet.getBoundingClientRect(); // 배치를 한 번 돌려 쓰는 글꼴을 읽기 시작하게
        await clonedDoc.fonts?.ready;
    }
}

/**
 * html2canvas 는 글자 높이를 원본 문서에서 img 하나를 써서 재는데,
 * Tailwind 기본 규칙(img { display:block })이 걸리면 글자를 아래로 내려 찍는다.
 * 그리는 동안만 그 측정용 img 를 인라인으로 둔다.
 */
export async function withHtml2CanvasTextMetricsFix<T>(run: () => Promise<T>): Promise<T> {
    const style = document.createElement("style");
    style.setAttribute("data-html2canvas-metrics-fix", "");
    style.textContent = 'body > div > img[width="1"][height="1"] { display: inline !important; }';
    document.head.appendChild(style);
    try {
        return await run();
    } finally {
        style.remove();
    }
}
