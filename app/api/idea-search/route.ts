import { createClient } from "@supabase/supabase-js";

import { decideIdeaSimilarity } from "@/lib/foundry-similarity";
import { IDEA_SEARCH_MATCH_THRESHOLD, IDEA_SEARCH_MAX_LENGTH, IDEA_SEARCH_MIN_LENGTH } from "@/lib/idea-search";
import { retrieveSimilarTools } from "@/lib/similarity-index";
import { checkToolSimilarity } from "@/lib/tool-similarity";

export const maxDuration = 60;

const MAX_BODY_BYTES = 8192;

function json(body: object, status = 200) {
    return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function readBody(request: Request): Promise<string | null> {
    const reader = request.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0;
    let text = "";
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) return text + decoder.decode();
            size += value.byteLength;
            if (size > MAX_BODY_BYTES) {
                await reader.cancel();
                return null;
            }
            text += decoder.decode(value, { stream: true });
        }
    } finally {
        reader.releaseLock();
    }
}

export async function POST(request: Request) {
    if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
        return json({ error: "Expected a JSON request." }, 415);
    }
    let body: unknown;
    try {
        const text = await readBody(request);
        if (text === null) return json({ error: "Request is empty or too large." }, 400);
        body = JSON.parse(text);
    } catch {
        return json({ error: "Invalid request body." }, 400);
    }
    if (typeof body !== "object" || body === null || !("description" in body) || typeof body.description !== "string") {
        return json({ error: "Enter a description of your idea." }, 400);
    }
    const description = body.description.trim();
    if (description.length < IDEA_SEARCH_MIN_LENGTH || description.length > IDEA_SEARCH_MAX_LENGTH) {
        return json({ error: `Enter between ${IDEA_SEARCH_MIN_LENGTH} and ${IDEA_SEARCH_MAX_LENGTH} characters.` }, 400);
    }

    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
        console.error("[idea-search] Database is not configured");
        return json({ error: "Idea search is temporarily unavailable." }, 503);
    }

    try {
        const supabase = createClient(url, key);
        const { data: allowed, error } = await supabase.rpc("consume_idea_search_quota");
        if (error || typeof allowed !== "boolean") {
            console.error("[idea-search] Could not verify search quota");
            return json({ error: "Idea search is temporarily unavailable." }, 503);
        }
        if (!allowed) return json({ error: "The shared search limit has been reached. Please try again later." }, 429);

        const document = { packageName: "", name: "", description, categories: [] };
        const check = await checkToolSimilarity(document, {
            retrieve: (query, limit) => retrieveSimilarTools(supabase, query, limit, false),
            decide: (query, candidate) => decideIdeaSimilarity(query, candidate, 40_000),
        }, 1);
        const matches = check.matches
            .filter((match) => match.probability >= IDEA_SEARCH_MATCH_THRESHOLD)
            .map(({ id, name, description: toolDescription, categories, probability }) => ({
                id, name, description: toolDescription, categories, probability,
            }));
        if (check.status === "incomplete" && check.matches.length === 0) {
            return json({ error: "The search could not be completed. Please try again later." }, 503);
        }
        return json({ status: check.status, matches });
    } catch {
        console.error("[idea-search] Search failed");
        return json({ error: "Idea search is temporarily unavailable." }, 503);
    }
}
