/**
 * Cloudflare Pages 고급 모드 워커. public/_routes.json 으로 /assets/* 요청에만 붙는다.
 *
 * 왜 필요한가: Pages 는 없는 파일을 요청하면 index.html 을 돌려주는데(SPA 대체),
 * /assets/* 에는 _headers 의 「1년 · immutable」 캐시가 붙어서 그 HTML 이 JS 주소로
 * Cloudflare 캐시와 브라우저에 1년 동안 남는다(2026-12-18 배포 때 화면이 깨진 원인).
 * 그래서 /assets/ 아래에서 HTML 이 나오면 404 로 바꾸고 캐시에 남기지 않는다.
 */
const IMMUTABLE = "public, max-age=31536000, immutable, no-transform";

export default {
    async fetch(request, env) {
        const res = await env.ASSETS.fetch(request);
        const type = res.headers.get("content-type") || "";

        if (type.startsWith("text/html")) {
            return new Response("Not Found", {
                status: 404,
                headers: {
                    "content-type": "text/plain; charset=utf-8",
                    "cache-control": "no-store",
                    "x-content-type-options": "nosniff",
                },
            });
        }

        // 워커가 돌려주는 응답에는 _headers 가 붙지 않을 수 있어서, 실제 파일의 캐시 규칙을 직접 단다
        if (res.status === 200) {
            const out = new Response(res.body, res);
            out.headers.set("cache-control", IMMUTABLE);
            return out;
        }
        return res;
    },
};
