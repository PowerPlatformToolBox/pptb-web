import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = await readFile(new URL("../app/(authenticated)/admin/tool-intakes/page.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const submitSource = await readFile(new URL("../app/(authenticated)/submit-tool/page.tsx", import.meta.url), "utf8");
const submitCompiled = ts.transpileModule(submitSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const dashboardSource = await readFile(new URL("../app/(authenticated)/dashboard/page.tsx", import.meta.url), "utf8");
const dashboardCompiled = ts.transpileModule(dashboardSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const policySource = await readFile(new URL("../lib/tool-similarity.ts", import.meta.url), "utf8");
const policy = {};
vm.runInNewContext(ts.transpileModule(policySource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: policy, console });
const overrideSource = await readFile(new URL("../components/SimilarityOverride.tsx", import.meta.url), "utf8");
const overrideExports = {};
vm.runInNewContext(ts.transpileModule(overrideSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText, {
    exports: overrideExports,
    require(name) {
        if (name === "next/link") return { default: ({ children }) => children };
        if (name === "@/lib/tool-similarity") return policy;
        return require(name);
    },
});

test("override explanation shows how many trimmed characters are still required", () => {
    const render = (reason) => renderToStaticMarkup(React.createElement(overrideExports.SimilarityOverride, {
        matches: [], checked: true, reason, onCheckedChange() {}, onReasonChange() {},
    }));
    assert.match(render("  x  "), /1 of 50 characters\. 49 more characters required/);
    assert.match(render("x".repeat(49)), /49 of 50 characters\. 1 more character required/);
    const complete = render("x".repeat(50));
    assert.match(complete, /50 characters\. Minimum reached/);
    const descriptionId = complete.match(/aria-describedby="([^"]+)"/)?.[1];
    assert.ok(descriptionId);
    assert.ok(complete.includes(`id="${descriptionId}" aria-live="polite"`));
});

function mountReview(cspExceptions, overrides = {}) {
    const intake = {
        id: "intake-id", package_name: "test-tool", version: "1.0.0", display_name: "Test Tool",
        description: "Test submission", license: "MIT", contributors: [], configurations: {},
        status: "pending_review", created_at: "2026-11-04", csp_exceptions: cspExceptions, ...overrides,
    };
    const states = [[intake], false, null, "pending_review", null, "", false, true, "token"];
    let index = 0;
    const exports = {};
    const wrapper = ({ children }) => React.createElement("div", null, children);
    vm.runInNewContext(compiled, {
        exports,
        require(name) {
            if (name === "react") return {
                ...React,
                useEffect() {},
                useState(initial) {
                    const i = index++;
                    if (!(i in states)) states[i] = initial;
                    return [states[i], (next) => { states[i] = next; }];
                },
            };
            if (name === "next/link") return { default: wrapper };
            if (name === "@/components/Container") return { Container: wrapper };
            if (name === "@/components/animations") return { FadeIn: wrapper, SlideIn: wrapper };
            if (name === "@/components/PackageIconPreview") return { PackageIconPreview: () => null };
            if (name === "@/lib/useSupabase") return { useSupabase: () => ({ supabase: null }) };
            return require(name);
        },
    });
    return {
        showLatest(version) {
            states[9] = { id: intake.id, version };
        },
        tree() {
            index = 0;
            return exports.default();
        },
    };
}

test("reviewers see incomplete checks, retained matches and override explanations", () => {
    const ui = mountReview(null, {
        similarity_check: {
            status: "incomplete",
            failures: [{ stage: "decision", code: "timeout" }],
            matches: [{ id: "tool-id", name: "Similar Tool", probability: 0.95 }],
        },
        similarity_override_reason: "This tool supports a distinct workflow.",
    });
    const html = renderToStaticMarkup(ui.tree());
    assert.match(html, /manual review required/i);
    assert.match(html, /decision: timeout/);
    assert.match(html, /Similar Tool/);
    assert.match(html, /95\.0%/);
    assert.match(html, /Similarity override submitted/);
    assert.match(html, /This tool supports a distinct workflow/);
});

test("approved intake keeps conversion pinned and offers independent review for a different version", () => {
    const ui = mountReview(null, { version: "1.1.0", status: "approved" });
    findButton(ui.tree(), "Review").props.onClick();
    ui.showLatest("1.2.0");
    const tree = ui.tree();
    assert.ok(findButton(tree, "Convert approved 1.1.0"));
    assert.ok(findButton(tree, "Review 1.2.0"));
    assert.match(renderToStaticMarkup(tree), /existing approval does not carry over/);
});

test("an already-published intake offers finalization, not replacement", () => {
    const ui = mountReview(null, { version: "1.1.0", status: "approved", conversion_receipt: { version: "1.1.0" } });
    findButton(ui.tree(), "Review").props.onClick();
    ui.showLatest("1.2.0");
    assert.ok(findButton(ui.tree(), "Finalize 1.1.0"));
    assert.equal(findButton(ui.tree(), "Review 1.2.0"), null);
});

function findButton(tree, label) {
    if (!tree || typeof tree !== "object") return null;
    if (tree.type === "button" && tree.props.children === label) return tree;
    for (const child of React.Children.toArray(tree.props?.children)) {
        const found = findButton(child, label);
        if (found) return found;
    }
    return null;
}

function findElement(tree, predicate) {
    if (!tree || typeof tree !== "object") return null;
    if (predicate(tree)) return tree;
    for (const child of React.Children.toArray(tree.props?.children)) {
        const found = findElement(child, predicate);
        if (found) return found;
    }
    return null;
}

function mountSubmission(response) {
    const states = ["", "", "", [], [{ id: 1, name: "Data" }], [], "", "", false, false, false, false, null, null, null, false, "", new Set()];
    let index = 0;
    let requests = 0;
    const exports = {};
    const wrapper = ({ children }) => React.createElement("div", null, children);
    const similarityOverride = () => null;
    vm.runInNewContext(submitCompiled, {
        exports,
        require(name) {
            if (name === "react") return {
                ...React,
                useEffect() {},
                useState(initial) {
                    const i = index++;
                    if (!(i in states)) states[i] = initial;
                    return [states[i], (next) => { states[i] = typeof next === "function" ? next(states[i]) : next; }];
                },
            };
            if (name === "next/link") return { default: wrapper };
            if (name === "@headlessui/react") return { Combobox: wrapper, ComboboxInput: wrapper, ComboboxOption: wrapper, ComboboxOptions: wrapper };
            if (name === "@heroicons/react/24/outline") return { XMarkIcon: () => null };
            if (name === "@/components/Container") return { Container: wrapper };
            if (name === "@/components/animations") return { FadeIn: wrapper, SlideIn: wrapper };
            if (name === "@/components/PackageIconPreview") return { PackageIconPreview: () => null };
            if (name === "@/components/SimilarityOverride") return { SimilarityOverride: similarityOverride, SimilarityMatches: () => null };
            if (name === "@/lib/ideas") return { canVoteForIdea: () => true };
            if (name === "@/lib/tool-similarity") return policy;
            if (name === "@/lib/useSupabase") return { useSupabase: () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "token" } } }) } } }) };
            return require(name);
        },
        fetch: async () => { requests++; return { ok: false, json: async () => response }; },
        console,
    });
    return {
        tree() { index = 0; return exports.default(); },
        similarityOverride,
        get requests() { return requests; },
    };
}

function populateSubmission(ui) {
    findElement(ui.tree(), (node) => node.props?.id === "packageName").props.onChange({ target: { value: "test-tool" } });
    findElement(ui.tree(), (node) => node.props?.id === "linkedinProfileUrl").props.onChange({ target: { value: "https://linkedin.com/in/test" } });
    findElement(ui.tree(), (node) => node.type === "input" && node.props.type === "checkbox").props.onChange();
}

test("submit requires package, profile, and at least one category", () => {
    const ui = mountSubmission({});
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    findElement(ui.tree(), (node) => node.props?.id === "packageName").props.onChange({ target: { value: "test-tool" } });
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    findElement(ui.tree(), (node) => node.props?.id === "linkedinProfileUrl").props.onChange({ target: { value: "https://linkedin.com/in/test" } });
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    findElement(ui.tree(), (node) => node.type === "input" && node.props.type === "checkbox").props.onChange();
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, false);
    findElement(ui.tree(), (node) => node.type === "input" && node.props.type === "checkbox").props.onChange();
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
});

test("a duplicate package stays disabled until the package changes", async () => {
    const ui = mountSubmission({ step: "duplicate_check", error: "Already submitted" });
    populateSubmission(ui);
    const submit = () => findElement(ui.tree(), (node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    await submit();
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    await submit();
    assert.equal(ui.requests, 1);
    findElement(ui.tree(), (node) => node.props?.id === "packageName").props.onChange({ target: { value: " TEST-TOOL " } });
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    findElement(ui.tree(), (node) => node.props?.id === "packageName").props.onChange({ target: { value: "another-tool" } });
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, false);
    await submit();
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    findElement(ui.tree(), (node) => node.props?.id === "packageName").props.onChange({ target: { value: "test-tool" } });
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    assert.ok(findElement(ui.tree(), (node) => node.props?.id === "duplicate-package-error"));
});

test("a similar match disables submission until the override is complete", async () => {
    const ui = mountSubmission({ step: "similarity_check", error: "Override required", matches: [{ id: "similar" }] });
    populateSubmission(ui);
    await findElement(ui.tree(), (node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    findElement(ui.tree(), (node) => node.type === ui.similarityOverride).props.onCheckedChange(true);
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    findElement(ui.tree(), (node) => node.type === ui.similarityOverride).props.onReasonChange(" ".repeat(50));
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    findElement(ui.tree(), (node) => node.type === ui.similarityOverride).props.onReasonChange("a".repeat(50));
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, false);
    findElement(ui.tree(), (node) => node.type === ui.similarityOverride).props.onReasonChange("a".repeat(2001));
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
    findElement(ui.tree(), (node) => node.type === ui.similarityOverride).props.onCheckedChange(false);
    assert.equal(findButton(ui.tree(), "Submit Tool").props.disabled, true);
});

test("resubmission requires a complete similarity override", () => {
    const tool = { id: "intake-id", name: "Test", user_id: "user-id", isIntake: true, status: "needs_changes" };
    const states = [{ id: "user-id" }, [tool], [], [], false, 1, null, false, "downloads", "my", false, "token", {}, {}, { toolId: tool.id, matches: [], checked: false, reason: "" }];
    let index = 0;
    const exports = {};
    const wrapper = ({ children }) => React.createElement("div", null, children);
    const similarityOverride = () => null;
    vm.runInNewContext(dashboardCompiled, {
        exports,
        require(name) {
            if (name === "react") return {
                ...React,
                useEffect() {},
                useMemo: (callback) => callback(),
                useRef: (initial) => ({ current: initial }),
                useState(initial) {
                    const i = index++;
                    if (!(i in states)) states[i] = initial;
                    return [states[i], (next) => { states[i] = typeof next === "function" ? next(states[i]) : next; }];
                },
            };
            if (name === "next/link" || name === "next/image") return { default: wrapper };
            if (name === "@heroicons/react/24/outline") return new Proxy({}, { get: () => wrapper });
            if (name === "@/components/Container") return { Container: wrapper };
            if (name === "@/components/animations") return { FadeIn: wrapper, SlideIn: wrapper };
            if (name === "@/components/IdeaDetails") return { IdeaBadges: wrapper, IdeaLinks: wrapper };
            if (name === "@/components/SimilarityOverride") return { SimilarityOverride: similarityOverride };
            if (name === "@/lib/tool-similarity") return policy;
            if (name === "@/lib/constants/tool-statuses") return { TOOL_STATUSES: {} };
            return require(name);
        },
        console,
    });
    const tree = () => { index = 0; return exports.default(); };
    assert.equal(findButton(tree(), "Resubmit").props.disabled, true);
    assert.equal(findButton(tree(), "Submit override").props.disabled, true);
    findElement(tree(), (node) => node.type === similarityOverride).props.onCheckedChange(true);
    assert.equal(findButton(tree(), "Submit override").props.disabled, true);
    findElement(tree(), (node) => node.type === similarityOverride).props.onReasonChange("a".repeat(50));
    assert.equal(findButton(tree(), "Submit override").props.disabled, false);
});

test("Review opens structured CSP exceptions with their domain and escaped reason", () => {
    const ui = mountReview({
        "connect-src": [
            { domain: "https://api.example.test", exceptionReason: "Fetch records\n<script>unsafe()</script>" },
            "https://legacy.example.test",
        ],
        "img-src": [{ domain: "https://images.example.test", exceptionReason: "Load tool icons" }],
    });
    assert.doesNotMatch(renderToStaticMarkup(ui.tree()), /CSP Exceptions Requested/);
    findButton(ui.tree(), "Review").props.onClick();
    const html = renderToStaticMarkup(ui.tree());
    for (const text of ["CSP Exceptions Requested:", "connect-src:", "img-src:", "https://api.example.test", "https://legacy.example.test", "https://images.example.test", "Load tool icons", "Reason:"]) {
        assert.ok(html.includes(text), text);
    }
    assert.match(html, /Fetch records\n&lt;script&gt;unsafe\(\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>/);
    findButton(ui.tree(), "Close").props.onClick();
    assert.doesNotMatch(renderToStaticMarkup(ui.tree()), /CSP Exceptions Requested/);
});

test("Review preserves legacy string exceptions and handles absent or empty exceptions", () => {
    for (const exceptions of [{ "script-src": ["https://scripts.example.test"] }, null, {}]) {
        const ui = mountReview(exceptions);
        findButton(ui.tree(), "Review").props.onClick();
        const html = renderToStaticMarkup(ui.tree());
        assert.match(html, /Review Actions/);
        if (exceptions?.["script-src"]) {
            assert.match(html, /https:\/\/scripts\.example\.test/);
            assert.doesNotMatch(html, /Reason:/);
        } else {
            assert.doesNotMatch(html, /CSP Exceptions Requested/);
        }
    }
});
