import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = await readFile(new URL("../app/api/submit-tool/route.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const similaritySource = await readFile(new URL("../lib/tool-similarity.ts", import.meta.url), "utf8");
const similarityExports = {};
vm.runInNewContext(ts.transpileModule(similaritySource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: similarityExports, console });

async function submit({
    status = "needs_changes",
    owner = "user-id",
    inline = false,
    authenticated = true,
    failure,
    validPackage = true,
    contributors = [{ name: "New contributor", url: "https://example.test" }],
    similarityCheck = { status: "completed", matches: [], failures: [], requiresOverride: false },
    similarityOverride = false,
    similarityOverrideReason = "",
    retained = {},
    description = "Updated description",
    threshold,
} = {}) {
    const original = status
        ? {
              id: "intake-id",
              package_name: "test-tool",
              submitted_by: owner,
              status,
              version: "1.0.0",
              display_name: "Original Tool",
              description: "Original description",
              license: "MIT",
              icon: null,
              csp_exceptions: null,
              configurations: null,
              validation_warnings: null,
              features: null,
              min_api: null,
              mcp_enabled: false,
              tool_idea_id: "idea-id",
              reviewer_notes: "Please fix",
              reviewed_by: "admin-id",
              reviewed_at: "2026-01-01T00:00:00Z",
              created_at: "2025-01-01T00:00:00Z",
          }
        : null;
    let intake = original && { ...original };
    let categories = original ? [{ tool_intake_id: "intake-id", category_id: 1 }] : [];
    let contributorLinks = original ? [{ tool_intake_id: "intake-id", contributor_id: "old-contributor" }] : [];
    const calls = [];
    const emails = [];
    const discordEvents = [];
    const packageInfo = {
        name: "test-tool",
        version: "2.0.0",
        displayName: "Updated Tool",
        description,
        license: "MIT",
        contributors,
        configurations: { repository: "https://example.test/repo" },
        features: { minAPI: "1.2.3" },
    };
    const supabase = {
        auth: { getUser: async () => ({ data: { user: authenticated ? { id: "user-id", email: "developer@example.test" } : null }, error: null }) },
        rpc(name, args) {
            calls.push({ table: name, method: "rpc", args: [args] });
            return {
                async maybeSingle() {
                    if (failure === "rpc_failure") return { data: null, error: { message: "Transaction failed" } };
                    if (failure === "concurrent_update") return { data: null, error: null };
                    intake = { ...intake, ...args.p_values, reviewer_notes: null, reviewed_by: null, reviewed_at: null };
                    categories = args.p_category_ids.map((category_id) => ({ tool_intake_id: intake.id, category_id }));
                    contributorLinks = args.p_contributors.map(() => ({ tool_intake_id: intake.id, contributor_id: "new-contributor" }));
                    return { data: intake, error: null };
                },
            };
        },
        from(table) {
            let operation = "select";
            let values;
            const filters = [];
            const query = {
                then(resolve, reject) {
                    let result = { data: null, error: null };
                    const key = `${table}:${operation}`;
                    if (failure === key) {
                        result.error = { message: "Database failure" };
                    } else if (table === "tool_intakes") {
                        if (operation === "select") result.data = intake;
                        if (operation === "insert") {
                            intake = { id: "new-intake-id", ...values };
                            result.data = intake;
                        }
                        if (operation === "update" && failure !== "concurrent_update") {
                            const matches = filters.every(([column, value]) => intake?.[column] === value);
                            if (matches) {
                                intake = { ...intake, ...values };
                                result.data = intake;
                            }
                        }
                        if (operation === "delete") intake = null;
                    } else if (table === "tool_intake_categories") {
                        if (operation === "select") result.data = categories;
                        if (operation === "delete") categories = [];
                        if (operation === "insert") categories = [...categories, ...values];
                    } else if (table === "tool_intake_contributors") {
                        if (operation === "select") result.data = contributorLinks;
                        if (operation === "delete") contributorLinks = [];
                        if (operation === "insert") contributorLinks.push(...(Array.isArray(values) ? values : [values]));
                    } else if (table === "categories") {
                        result.data = failure === "invalid_category" ? [] : [{ id: 1, name: "Data" }, { id: 2, name: "Documentation" }];
                    } else if (table === "contributors") {
                        result.data = failure === "contributors:insert" ? null : { id: "new-contributor" };
                    } else if (table === "tool_ideas") {
                        result.data = failure === "pptb_idea" ? null : { id: "idea-id" };
                    } else if (table === "tool_similarity_overrides") {
                        if (operation === "select") result.data = retained[filters.find(([column]) => column === "document_hash")?.[1]] || null;
                        if (operation === "upsert") retained[values.document_hash] = { matches: values.matches };
                    }
                    return Promise.resolve(result).then(resolve, reject);
                },
            };
            for (const method of ["select", "eq", "in", "single", "maybeSingle", "upsert", "delete", "update", "insert"]) {
                query[method] = (...args) => {
                    calls.push({ table, method, args });
                    if (["upsert", "delete", "update", "insert"].includes(method)) {
                        operation = method;
                        values = args[0];
                    }
                    if (method === "eq") filters.push(args);
                    return query;
                };
            }
            return query;
        },
    };
    const exports = {};
    vm.runInNewContext(compiled, {
        exports,
        require(name) {
            if (name === "@/lib/resend") return { sendEmail: async (email) => emails.push(email) };
            if (name === "@/lib/similarity-index") return { createSimilarityServices: () => ({}) };
            if (name === "@/lib/tool-similarity") return {
                checkToolSimilarity: async (_document, _services, overrideThreshold) => ({ ...similarityCheck, matches: [...similarityCheck.matches], overrideThreshold }),
                buildSimilarityText: (document) => JSON.stringify([document.name, document.description, document.categories]),
                isSimilarityMatch: (match) => typeof match?.id === "string" && typeof match?.probability === "number",
                parseSimilarityOverrideThreshold: similarityExports.parseSimilarityOverrideThreshold,
                SIMILARITY_CANDIDATE_LIMIT: 5,
                evaluateSimilaritySubmission: (check, override, reason) => check.requiresOverride && (!override || reason.trim().length < 50)
                    ? { allowed: false, error: "Override required" }
                    : { allowed: true, manualReviewRequired: check.status === "incomplete", override: check.requiresOverride ? { reason: reason.trim() } : null },
            };
            if (name === "@/lib/tool-validation") return { fetchNpmPackageInfo: async () => ({ success: true, data: packageInfo }) };
            if (name === "@/lib/version-extraction")
                return { extractVersionInfo: async () => ({ success: true, data: { minAPI: "1.2.3", mcpEnabled: true, warnings: ["Config warning"] } }) };
            if (name === "@pptb/validate")
                return { validatePackageJson: async () => ({ valid: validPackage, packageInfo, errors: ["Invalid package"], warnings: ["Package warning"] }) };
            if (name === "@pptb/validate/npm")
                return { validatePackageStructure: async () => ({ success: true, data: { hasDistFolder: true, hasDistIndexHtml: true } }) };
            if (name === "@/lib/discord-notify")
                return {
                    notifyDiscordAfterResponse: (type, build) => discordEvents.push({ type, build }),
                    toDiscordTool: (tool) => ({ id: tool.id, name: tool.name || tool.display_name }),
                    toDiscordActor: () => ({ name: "Actor" }),
                    getDiscordActor: async () => ({ name: "Actor" }),
                    getSiteUrl: () => "https://site.test",
                    truncate: (value) => value,
                };
            if (name === "@supabase/supabase-js") return { createClient: () => supabase };
            if (name === "next/server") return { NextResponse: { json: (body, options) => Response.json(body, options) } };
            return require(name);
        },
        process: { env: { SUPABASE_URL: "https://example.test", SUPABASE_SERVICE_ROLE_KEY: "test", SIMILARITY_OVERRIDE_THRESHOLD: threshold } },
        console: { error() {}, warn() {}, log() {} },
    });
    const response = await exports.POST({
        headers: new Headers({ authorization: "Bearer " + "test-user-token" }),
        json: async () =>
            inline
                ? { intakeId: "intake-id", similarityOverride, similarityOverrideReason }
                : { packageName: " Test-Tool ", categoryIds: [2], linkedinProfileUrl: "https://linkedin.com/in/developer", toolIdeaId: "idea-id", similarityOverride, similarityOverrideReason },
    });
    return { status: response.status, body: await response.json(), calls, intake, original, categories, contributorLinks, emails, discordEvents };
}

test("high similarity blocks submission until an explicit explanation is supplied", async () => {
    const similarityCheck = { status: "completed", matches: [{ id: "match", probability: 0.9 }], failures: [], requiresOverride: true };
    const blocked = await submit({ status: null, similarityCheck });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.step, "similarity_check");
    assert.equal(blocked.body.matches[0].id, "match");
    assert.ok(!blocked.calls.some(({ table, method }) => table === "tool_intakes" && method === "insert"));
    const allowed = await submit({ status: null, similarityCheck, similarityOverride: true, similarityOverrideReason: "This tool supports a different workflow and distinct capabilities." });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.intake.similarity_check.matches[0].probability, 0.9);
    assert.equal(allowed.body.data.similarityMatches[0].id, "match");
    assert.equal(allowed.intake.similarity_override_reason, "This tool supports a different workflow and distinct capabilities.");
});

test("incomplete checks are persisted and flagged for submitters and reviewers", async () => {
    const similarityCheck = { status: "incomplete", matches: [], failures: [{ stage: "decision", code: "timeout" }], requiresOverride: false };
    const result = await submit({ inline: true, similarityCheck });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.similarityManualReviewRequired, true);
    assert.equal(result.intake.similarity_check.failures[0].stage, "decision");
    assert.match(result.emails[0].data.similarityStatus, /manual review/i);
    assert.equal((await result.discordEvents[0].build()).similarityStatus, "incomplete");
    const transaction = result.calls.find(({ table }) => table === "resubmit_tool_intake");
    assert.equal(transaction.args[0].p_values.similarity_check.status, "incomplete");
});

test("a high match with a failed comparison still requires and records the override", async () => {
    const similarityCheck = {
        status: "incomplete", matches: [{ id: "match", probability: 0.95 }],
        failures: [{ stage: "decision", code: "timeout" }], requiresOverride: true,
    };
    const blocked = await submit({ inline: true, similarityCheck });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.manualReviewRequired, true);
    const allowed = await submit({ inline: true, similarityCheck, similarityOverride: true, similarityOverrideReason: "This tool supports a different workflow and distinct capabilities." });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.data.similarityManualReviewRequired, true);
    assert.match(allowed.emails[0].data.similarityStatus, /manual review/i);
    assert.match(allowed.emails[0].data.similarityStatus, /override/i);
    const discord = await allowed.discordEvents[0].build();
    assert.equal(discord.similarityStatus, "incomplete");
    assert.equal(discord.similarityOverrideUsed, true);
});

test("a previously detected high match survives a failed retry for the same document", async () => {
    const retained = {};
    const high = { status: "completed", matches: [{ id: "match", probability: 0.95 }], failures: [], requiresOverride: true };
    const failed = { status: "incomplete", matches: [], failures: [{ stage: "retrieval", code: "timeout" }], requiresOverride: false };
    assert.equal((await submit({ status: null, retained, similarityCheck: high })).status, 409);
    const blocked = await submit({ status: null, retained, similarityCheck: failed });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.matches[0].probability, 0.95);
    assert.equal(blocked.body.manualReviewRequired, true);
    const allowed = await submit({ status: null, retained, similarityCheck: failed, similarityOverride: true, similarityOverrideReason: "This tool supports a different workflow and distinct capabilities." });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.intake.similarity_check.matches[0].probability, 0.95);
    assert.equal(allowed.body.data.similarityManualReviewRequired, true);
    const changed = await submit({ status: null, retained, similarityCheck: failed, description: "Different description" });
    assert.equal(changed.status, 200);
});

test("a database failure retaining or reading high matches cannot bypass enforcement", async () => {
    const high = { status: "completed", matches: [{ id: "match", probability: 0.95 }], failures: [], requiresOverride: true };
    assert.equal((await submit({ status: null, similarityCheck: high, failure: "tool_similarity_overrides:upsert" })).status, 500);
    assert.equal((await submit({ status: null, failure: "tool_similarity_overrides:select" })).status, 500);
});

test("the configured threshold applies to new and retained results", async () => {
    const retained = {};
    const match = { status: "completed", matches: [{ id: "match", probability: 0.85 }], failures: [], requiresOverride: false };
    const failed = { status: "incomplete", matches: [], failures: [{ stage: "retrieval", code: "timeout" }], requiresOverride: false };
    assert.equal((await submit({ status: null, retained, similarityCheck: match, threshold: "0.8" })).status, 409);
    assert.equal((await submit({ status: null, retained, similarityCheck: failed, threshold: "0.8" })).status, 409);
    const raised = await submit({ status: null, retained, similarityCheck: failed, threshold: "0.9" });
    assert.equal(raised.status, 200);
    assert.equal(raised.intake.similarity_check.overrideThreshold, 0.9);
    assert.equal(raised.body.data.similarityManualReviewRequired, true);
});

test("invalid threshold configuration stops submissions explicitly", async () => {
    const result = await submit({ status: null, threshold: "90" });
    assert.equal(result.status, 500);
    assert.equal(result.body.step, "configuration");
    assert.ok(!result.calls.some(({ table, method }) => table === "tool_intakes" && method === "insert"));
});

test("resubmission refreshes the existing intake and replaces categories and contributors", async () => {
    const result = await submit();
    assert.equal(result.status, 200);
    assert.equal(result.body.data.id, "intake-id");
    assert.equal(result.intake.created_at, result.original.created_at);
    assert.equal(result.intake.submitted_by, "user-id");
    assert.equal(result.intake.status, "pending_review");
    assert.equal(result.intake.version, "2.0.0");
    assert.equal(result.intake.display_name, "Updated Tool");
    assert.equal(result.intake.description, "Updated description");
    assert.equal(result.intake.min_api, "1.2.3");
    assert.equal(result.intake.mcp_enabled, true);
    assert.equal(result.intake.reviewer_notes, null);
    assert.equal(result.intake.reviewed_by, null);
    assert.equal(result.intake.reviewed_at, null);
    assert.deepEqual(Array.from(result.intake.validation_warnings), ["Package warning", "Config warning"]);
    assert.deepEqual(Array.from(result.categories, (relation) => relation.category_id), [2]);
    assert.deepEqual(result.contributorLinks.map((relation) => relation.contributor_id), ["new-contributor"]);
    assert.equal(result.emails.length, 1);
    assert.ok(!result.calls.some(({ table, method }) => table === "tool_intakes" && ["insert", "delete"].includes(method)));
    const transaction = result.calls.find(({ table, method }) => table === "resubmit_tool_intake" && method === "rpc");
    assert.equal(transaction.args[0].p_intake_id, "intake-id");
    assert.equal(transaction.args[0].p_submitted_by, "user-id");
    assert.ok(!result.calls.some(({ table, method }) => ["tool_intake_categories", "tool_intake_contributors"].includes(table) && ["insert", "delete"].includes(method)));
});

test("inline resubmission reuses saved categories and idea without overwriting the developer profile", async () => {
    const result = await submit({ inline: true });
    assert.equal(result.status, 200);
    assert.equal(result.intake.tool_idea_id, "idea-id");
    assert.deepEqual(Array.from(result.categories, (relation) => relation.category_id), [1]);
    assert.ok(!result.calls.some(({ table, method }) => table === "user_profiles" && method === "upsert"));
});

test("tool submission enforces Tool Ideas only before writing an intake", async () => {
    const result = await submit({ status: null, failure: "pptb_idea" });
    assert.equal(result.status, 400);
    assert.ok(result.calls.some(({ table, method, args }) => table === "tool_ideas" && method === "eq" && args[0] === "idea_type" && args[1] === "tool"));
    assert.ok(!result.calls.some(({ table, method }) => table === "tool_intakes" && method === "insert"));
});

test("resubmission removes stale contributor links even when the new package has none", async () => {
    const result = await submit({ contributors: [] });
    assert.equal(result.status, 200);
    assert.deepEqual(result.contributorLinks, []);
});

test("new submissions still insert a pending-review intake", async () => {
    const result = await submit({ status: null });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.id, "new-intake-id");
    assert.equal(result.intake.status, "pending_review");
    assert.ok(result.calls.some(({ table, method }) => table === "tool_intakes" && method === "insert"));
    assert.deepEqual(
        result.discordEvents.map(({ type }) => type),
        ["tool-submission.new"],
    );
    const discordData = await result.discordEvents[0].build();
    assert.equal(discordData.tool.id, "new-intake-id");
    assert.equal(discordData.reviewUrl, "https://site.test/admin/tool-intakes");
    assert.deepEqual(discordData.submittedBy, { name: "Actor" });
});

for (const status of ["pending_review", "approved", "rejected", "converted_to_tool"]) {
    test(`existing ${status} intakes remain duplicate submissions`, async () => {
        const result = await submit({ status });
        assert.equal(result.status, 409);
        assert.equal(result.body.step, "duplicate_check");
        assert.deepEqual(result.intake, result.original);
        assert.equal(result.emails.length, 0);
        assert.equal(result.discordEvents.length, 0);
    });
}

for (const inline of [false, true]) {
    test(`resubmission requires ownership (${inline ? "inline" : "form"})`, async () => {
        const result = await submit({ owner: "another-user", inline });
        assert.equal(result.status, 403);
        assert.deepEqual(result.intake, result.original);
        assert.ok(!result.calls.some(({ method }) => ["insert", "delete", "update", "upsert"].includes(method)));
    });
}

test("resubmission requires authentication", async () => {
    const result = await submit({ authenticated: false, inline: true });
    assert.equal(result.status, 401);
    assert.equal(result.calls.length, 0);
});

test("inline resubmission rejects missing intakes", async () => {
    const result = await submit({ status: null, inline: true });
    assert.equal(result.status, 404);
    assert.equal(result.intake, null);
});

test("invalid npm packages leave the existing intake untouched", async () => {
    const result = await submit({ validPackage: false, inline: true });
    assert.equal(result.status, 400);
    assert.equal(result.body.step, "validation");
    assert.deepEqual(result.intake, result.original);
});

for (const failure of ["tool_intakes:select", "categories:select", "invalid_category", "rpc_failure", "concurrent_update"]) {
    test(`${failure} leaves the existing intake and relationships untouched`, async () => {
        const result = await submit({ failure });
        assert.equal(result.status, failure === "invalid_category" ? 400 : failure === "concurrent_update" ? 409 : 500);
        assert.deepEqual(result.intake, result.original);
        assert.deepEqual(Array.from(result.categories, (relation) => relation.category_id), [1]);
        assert.deepEqual(result.contributorLinks.map((relation) => relation.contributor_id), ["old-contributor"]);
        assert.equal(result.emails.length, 0);
    });
}

test("inline category lookup failure leaves the intake untouched", async () => {
    const result = await submit({ inline: true, failure: "tool_intake_categories:select" });
    assert.equal(result.status, 500);
    assert.deepEqual(result.intake, result.original);
    assert.ok(!result.calls.some(({ method }) => method === "rpc"));
});

test("category insert failure still rolls back a newly inserted intake", async () => {
    const result = await submit({ status: null, failure: "tool_intake_categories:insert" });
    assert.equal(result.status, 500);
    assert.equal(result.intake, null);
    assert.ok(result.calls.some(({ table, method }) => table === "tool_intakes" && method === "delete"));
});
