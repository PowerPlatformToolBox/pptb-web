import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const compile = async (path) => ts.transpileModule(await readFile(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const policySource = await compile("../lib/tool-similarity.ts");
const routeSource = await compile("../app/api/idea-search/route.ts");
const validDescription = "Compare security roles between Dataverse environments";
const candidates = [
    { id: "1", packageName: "tool-one", name: "One", description: "First tool", categories: ["Data"] },
    { id: "2", packageName: "tool-two", name: "Two", description: "Second tool", categories: [] },
];

async function post({ description = validDescription, raw, quota = true, quotaError = false, configured = true, retrieveError = false, failedDecision, matches = candidates, scores = { "1": 0.1, "2": 0.9 }, contentType = "application/json" } = {}) {
    const policy = {};
    const logs = [];
    vm.runInNewContext(policySource, { exports: policy, console: { error: (...args) => logs.push(args) } });
    const route = {};
    const calls = [];
    vm.runInNewContext(routeSource, {
        exports: route,
        require(name) {
            if (name === "@supabase/supabase-js") return { createClient: () => ({ rpc: async (rpc) => {
                calls.push(rpc);
                return { data: quota, error: quotaError ? {} : null };
            } }) };
            if (name === "@/lib/idea-search") return { IDEA_SEARCH_MIN_LENGTH: 20, IDEA_SEARCH_MAX_LENGTH: 2000, IDEA_SEARCH_MATCH_THRESHOLD: 0.9 };
            if (name === "@/lib/tool-similarity") return policy;
            if (name === "@/lib/similarity-index") return { retrieveSimilarTools: async (_, doc, limit, repair) => {
                calls.push({ doc, limit, repair });
                if (retrieveError) throw new policy.SimilarityServiceError("index_incomplete");
                return matches;
            } };
            if (name === "@/lib/foundry-similarity") return { decideIdeaSimilarity: async (_, candidate, timeout) => {
                calls.push({ decisionId: candidate.id, timeout });
                if (failedDecision === "all" || candidate.id === failedDecision) throw new Error("private provider details");
                return scores[candidate.id];
            } };
            throw new Error(`Unexpected import: ${name}`);
        },
        process: { env: configured ? { SUPABASE_URL: "https://example.test", SUPABASE_SERVICE_ROLE_KEY: "secret" } : {} },
        console: { error: (...args) => logs.push(args) },
        Response, TextDecoder,
    });
    const request = new Request("https://example.test/api/idea-search", {
        method: "POST",
        headers: { "content-type": contentType },
        body: raw ?? JSON.stringify({ description }),
    });
    const response = await route.POST(request);
    return { status: response.status, headers: response.headers, body: await response.json(), calls, logs };
}

test("anonymous idea search filters below 90% and returns scores and public fields", async () => {
    const result = await post();
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(result.body.status, "completed");
    assert.deepEqual(result.body.matches.map((match) => match.id), ["2"]);
    assert.equal(result.body.matches[0].probability, 0.9);
    assert.deepEqual(Object.keys(result.body.matches[0]).sort(), ["categories", "description", "id", "name", "probability"]);
    assert.equal(result.calls[0], "consume_idea_search_quota");
    assert.equal(result.calls[1].doc.description, validDescription);
    assert.equal(result.calls[1].doc.packageName, "");
    assert.equal(result.calls[1].limit, 5);
    assert.equal(result.calls[1].repair, false);
    assert.equal(result.calls[2].timeout, 40_000);
});

test("the 90% cutoff is inclusive and results are ranked by unrounded probability", async () => {
    const matches = ["below", "boundary", "above", "perfect"].map((id) => ({
        id, packageName: `tool-${id}`, name: id, description: "Example", categories: [],
    }));
    const result = await post({ matches, scores: { below: 0.899999, boundary: 0.9, above: 0.900001, perfect: 1 } });
    assert.deepEqual(result.body.matches.map((match) => [match.id, match.probability]), [
        ["perfect", 1], ["above", 0.900001], ["boundary", 0.9],
    ]);
});

for (const options of [
    { description: "too short" },
    { description: "x".repeat(2001) },
    { description: " ".repeat(30) },
    { description: null },
    { raw: "{" },
    { raw: "x".repeat(8193) },
    { contentType: "text/plain" },
    { contentType: "application/jsonp" },
]) {
    test(`invalid input is rejected before quota or model calls: ${JSON.stringify(options).slice(0, 100)}`, async () => {
        const result = await post(options);
        assert.ok(result.status === 400 || result.status === 415);
        assert.equal(result.calls.length, 0);
    });
}

for (const [options, status] of [
    [{ quota: false }, 429],
    [{ quotaError: true }, 503],
    [{ quota: null }, 503],
    [{ configured: false }, 503],
]) {
    test(`quota or configuration failure stops model calls: ${JSON.stringify(options)}`, async () => {
        const result = await post(options);
        assert.equal(result.status, status);
        assert.ok(result.calls.every((call) => call === "consume_idea_search_quota"));
    });
}

test("an empty catalog returns a completed search", async () => {
    const result = await post({ matches: [] });
    assert.equal(result.status, 200);
    assert.equal(result.body.status, "completed");
    assert.deepEqual(result.body.matches, []);
});

for (const length of [20, 2000]) {
    test(`a ${length}-character description is accepted`, async () => {
        const result = await post({ description: "x".repeat(length) });
        assert.equal(result.status, 200);
    });
}

test("incomplete retrieval never claims no matches", async () => {
    const result = await post({ retrieveError: true });
    assert.equal(result.status, 503);
    assert.equal(result.body.matches, undefined);
});

test("partial model failure is visible alongside completed matches", async () => {
    const result = await post({ failedDecision: "1" });
    assert.equal(result.status, 200);
    assert.equal(result.body.status, "incomplete");
    assert.deepEqual(result.body.matches.map((match) => match.id), ["2"]);
    assert.doesNotMatch(JSON.stringify({ body: result.body, logs: result.logs }), /private provider details|secret/);
});

test("partial failure remains visible when completed scores are below the threshold", async () => {
    const result = await post({ failedDecision: "2" });
    assert.equal(result.status, 200);
    assert.equal(result.body.status, "incomplete");
    assert.deepEqual(result.body.matches, []);
});

test("a completed security comparator decision can be returned as a match", async () => {
    const id = "7615b6ab-f1f5-4334-b053-efb0d141edd1";
    const matches = [{ id, packageName: "security-role-comparator", name: "Security Role Comparator", description: "Compare security roles across Dataverse environments", categories: [] }];
    const result = await post({ matches, scores: { [id]: 0.95 } });
    assert.equal(result.body.matches[0].id, id);
    assert.equal(result.body.matches[0].probability, 0.95);
});

test("complete model failure is an error, not an empty search", async () => {
    const result = await post({ failedDecision: "all" });
    assert.equal(result.status, 503);
    assert.equal(result.body.matches, undefined);
});
