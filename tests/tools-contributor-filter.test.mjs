import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import * as React from "react";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = await readFile(new URL("../app/(public)/tools/page.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const combobox = Object.fromEntries(["Combobox", "ComboboxButton", "ComboboxInput", "ComboboxOption", "ComboboxOptions"].map((name) => [name, function component() {}]));
const tools = [
    { id: "1", name: "Alpha", description: "", icon: "📦", categories: ["Data"], contributors: ["Zoe", "Alice"], downloads: 2, rating: 1, mcp_enabled: true },
    { id: "2", name: "Beta", description: "", icon: "📦", categories: ["Data"], contributors: ["Alice"], downloads: 5, rating: 2 },
    { id: "3", name: "Gamma", description: "", icon: "📦", categories: ["Other"], contributors: ["Bob"], downloads: 3, rating: 3, mcp_enabled: true },
    { id: "4", name: "Delta", description: "", icon: "📦", categories: [], contributors: [], downloads: 0, rating: 0 },
];

function mount(query = "") {
    const exports = {}, states = [tools, false, false, false, ""];
    let index = 0;
    const location = new URL(`https://example.test/tools${query}`);
    const window = {
        location,
        history: { replaceState(_state, _title, url) { location.href = url.href; } },
        dispatchEvent() {},
    };
    const wrapper = ({ children }) => React.createElement("div", null, children);
    vm.runInNewContext(compiled, {
        exports, window, URL, URLSearchParams, Event, console,
        require(name) {
            if (name === "react") return {
                ...React,
                useEffect() {},
                useState(value) {
                    const i = index++;
                    if (!(i in states)) states[i] = value;
                    return [states[i], (next) => { states[i] = next; }];
                },
                useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
            };
            if (name === "@headlessui/react") return combobox;
            if (name === "next/link" || name === "next/image") return { default: wrapper };
            if (name === "@/components/Container") return { Container: wrapper };
            if (name === "@/components/VerifiedCheckmark") return { VerifiedCheckmark: wrapper };
            return require(name);
        },
    });
    return { location, tree() { index = 0; return exports.default(); } };
}

function findAll(tree, predicate) {
    if (!tree || typeof tree !== "object") return [];
    return [...(predicate(tree) ? [tree] : []), ...React.Children.toArray(tree.props?.children).flatMap((child) => findAll(child, predicate))];
}

const options = (tree) => findAll(tree, (node) => node.type === combobox.ComboboxOption).map((node) => node.props.value);
const toolLinks = (tree) => findAll(tree, (node) => typeof node.props?.href === "string" && /^\/tools\/[^/]+$/.test(node.props.href)).map((node) => node.props.href);

test("contributor choices are distinct, alphabetical, and searchable", () => {
    const ui = mount();
    let tree = ui.tree();
    assert.deepEqual(options(tree), ["", "Alice", "Bob", "Zoe"]);
    findAll(tree, (node) => node.type === combobox.ComboboxInput)[0].props.onChange({ target: { value: " AL " } });
    tree = ui.tree();
    assert.deepEqual(options(tree), ["", "Alice"]);
    findAll(tree, (node) => node.type === combobox.Combobox)[0].props.onClose();
    assert.deepEqual(options(ui.tree()), ["", "Alice", "Bob", "Zoe"]);
});

test("contributor selection composes with existing filters, sorting, and independent clearing", () => {
    const ui = mount("?q=a&category=Data&mcp=true&sort=downloads&page=2");
    let tree = ui.tree();
    findAll(tree, (node) => node.type === combobox.Combobox)[0].props.onChange("Alice");
    assert.equal(ui.location.searchParams.get("contributor"), "Alice");
    assert.equal(ui.location.searchParams.has("page"), false);
    tree = ui.tree();
    assert.deepEqual(toolLinks(tree), ["/tools/1"]);
    findAll(tree, (node) => node.type === combobox.Combobox)[0].props.onChange("");
    assert.equal(ui.location.searchParams.has("contributor"), false);
    assert.equal(ui.location.searchParams.get("q"), "a");
    assert.equal(ui.location.searchParams.get("category"), "Data");
    assert.equal(ui.location.searchParams.get("mcp"), "true");
    assert.equal(ui.location.searchParams.get("sort"), "downloads");
    assert.deepEqual(toolLinks(ui.tree()), ["/tools/1"]);
});

test("shared contributor links, empty results, and clear all filters work", () => {
    const ui = mount("?contributor=Alice&sort=downloads");
    assert.deepEqual(toolLinks(ui.tree()), ["/tools/2", "/tools/1"]);
    ui.location.search = "?contributor=Bob&category=Data";
    const tree = ui.tree();
    assert.deepEqual(toolLinks(tree), []);
    assert.ok(findAll(tree, (node) => node.type === "h2" && node.props.children === "No tools found").length);
    findAll(tree, (node) => node.type === "button" && node.props.children === "Clear filters")[0].props.onClick();
    assert.equal(ui.location.search, "");
    assert.equal(toolLinks(ui.tree()).length, 4);
});
