"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Container } from "@/components/Container";
import { IDEA_SEARCH_MATCH_THRESHOLD, IDEA_SEARCH_MAX_LENGTH, IDEA_SEARCH_MIN_LENGTH } from "@/lib/idea-search";
import { isSimilarityProbability } from "@/lib/tool-similarity";

interface Match {
    id: string;
    name: string;
    description: string;
    categories: string[];
    probability: number;
}

interface SearchResult {
    status: "completed" | "incomplete";
    matches: Match[];
}

function isSearchResult(value: unknown): value is SearchResult {
    if (typeof value !== "object" || value === null || !("status" in value) || !("matches" in value)) return false;
    return (value.status === "completed" || value.status === "incomplete") && Array.isArray(value.matches) &&
        value.matches.every((match: unknown) =>
            typeof match === "object" && match !== null &&
            "id" in match && typeof match.id === "string" &&
            "name" in match && typeof match.name === "string" &&
            "description" in match && typeof match.description === "string" &&
            "categories" in match && Array.isArray(match.categories) && match.categories.every((category: unknown) => typeof category === "string") &&
            "probability" in match && isSimilarityProbability(match.probability) && match.probability >= IDEA_SEARCH_MATCH_THRESHOLD,
        );
}

export default function CheckIdeaPage() {
    const [description, setDescription] = useState("");
    const [searching, setSearching] = useState(false);
    const [error, setError] = useState("");
    const [result, setResult] = useState<SearchResult | null>(null);

    async function search(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (searching) return;
        const text = description.trim();
        if (text.length < IDEA_SEARCH_MIN_LENGTH || text.length > IDEA_SEARCH_MAX_LENGTH) {
            setError(`Enter between ${IDEA_SEARCH_MIN_LENGTH} and ${IDEA_SEARCH_MAX_LENGTH} characters.`);
            return;
        }
        setSearching(true);
        setError("");
        setResult(null);
        try {
            const response = await fetch("/api/idea-search", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ description: text }),
            });
            const data: unknown = await response.json();
            if (!response.ok) {
                const message = typeof data === "object" && data !== null && "error" in data && typeof data.error === "string"
                    ? data.error : "The search failed. Please try again.";
                setError(message);
            } else if (isSearchResult(data)) {
                setResult(data);
            } else {
                throw new Error("Invalid idea search response");
            }
        } catch (error) {
            console.error("[idea-search] Search request failed", error);
            setError("The search failed. Please try again.");
        } finally {
            setSearching(false);
        }
    }

    return (
        <main className="min-h-screen bg-slate-50 py-12 sm:py-16">
            <Container>
                <div className="mx-auto max-w-3xl">
                    <Link href="/tools" className="text-sm font-semibold text-blue-700 hover:underline">&larr; Back to tools</Link>
                    <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-900">Check your tool idea</h1>
                    <p className="mt-3 text-slate-600">Describe what you want to build and find existing marketplace tools that may be related. No sign-in is required.</p>
                    <form onSubmit={search} className="mt-8 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                        <label htmlFor="idea-description" className="block font-semibold text-slate-900">What would your tool do?</label>
                        <p id="idea-help" className="mt-1 text-sm text-slate-600">
                            Include the main task and capabilities. Use {IDEA_SEARCH_MIN_LENGTH}–{IDEA_SEARCH_MAX_LENGTH} characters.
                        </p>
                        <textarea
                            id="idea-description"
                            aria-describedby="idea-help idea-privacy"
                            value={description}
                            onChange={(event) => {
                                setDescription(event.target.value);
                                setResult(null);
                                setError("");
                            }}
                            disabled={searching}
                            maxLength={IDEA_SEARCH_MAX_LENGTH}
                            required
                            rows={6}
                            className="mt-3 block w-full rounded-lg border-slate-300 text-slate-900 focus:border-blue-500 focus:ring-blue-500"
                            placeholder="For example: A tool that compares security roles between Dataverse environments..."
                        />
                        <p id="idea-privacy" className="mt-3 text-sm text-slate-600">
                            Your description is sent to Microsoft Foundry for comparison and is not saved by this website. Do not include sensitive information.{" "}
                            <Link href="/policy/privacy" className="text-blue-700 underline">Privacy policy</Link>
                        </p>
                        <button type="submit" disabled={searching} className="mt-5 rounded-lg bg-blue-700 px-5 py-2.5 font-semibold text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60">
                            {searching ? "Checking..." : "Find related tools"}
                        </button>
                    </form>

                    {error && <p role="alert" className="mt-6 rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">{error}</p>}
                    {result && (
                        <section aria-live="polite" className="mt-8">
                            <h2 className="text-xl font-bold text-slate-900">Search results</h2>
                            {result.status === "incomplete" && (
                                <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900">
                                    The search was incomplete. Some tools could not be compared; please try again later.
                                </p>
                            )}
                            {result.matches.length === 0 ? (
                                <p className="mt-3 text-slate-600">
                                    {result.status === "incomplete"
                                        ? "No matches at or above 90% were found among the tools successfully compared."
                                        : "No matches at or above 90% were found."}
                                </p>
                            ) : (
                                <>
                                    <p className="mt-2 text-sm text-slate-600">These tools have a model-estimated task similarity of at least 90%. Review them to see whether they cover your idea.</p>
                                    <ul className="mt-4 space-y-3">
                                        {result.matches.map((match) => (
                                            <li key={match.id} className="rounded-lg border border-slate-200 bg-white p-4">
                                                <Link href={`/tools/${encodeURIComponent(match.id)}`} className="font-semibold text-blue-700 hover:underline">{match.name}</Link>
                                                <p className="mt-1 text-sm font-medium text-slate-700">{(match.probability * 100).toFixed(1)}% model-estimated task similarity</p>
                                                <p className="mt-1 text-sm text-slate-700">{match.description}</p>
                                                {match.categories.length > 0 && <p className="mt-2 text-xs text-slate-500">{match.categories.join(", ")}</p>}
                                            </li>
                                        ))}
                                    </ul>
                                </>
                            )}
                            <p className="mt-4 text-sm text-slate-600">AI results can miss relevant tools. <Link href="/tools" className="text-blue-700 underline">Browse all tools</Link> as well.</p>
                        </section>
                    )}
                </div>
            </Container>
        </main>
    );
}
