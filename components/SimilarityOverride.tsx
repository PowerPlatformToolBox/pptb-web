"use client";

import Link from "next/link";
import { useId } from "react";
import { SIMILARITY_OVERRIDE_MAX_LENGTH, SIMILARITY_OVERRIDE_MIN_LENGTH, type SimilarityMatch } from "@/lib/tool-similarity";

export function SimilarityMatches({ matches }: { matches: SimilarityMatch[] }) {
    return (
        <ul className="mt-2 space-y-2">
            {matches.map((match) => (
                <li key={match.id}>
                    <Link className="font-medium text-blue-700 underline" href={`/tools/${encodeURIComponent(match.id)}`} target="_blank">{match.name}</Link>
                    {" — "}{(match.probability * 100).toFixed(1)}% model-estimated duplicate probability
                    <p>{match.description}</p>
                </li>
            ))}
        </ul>
    );
}

export function SimilarityOverride({
    matches,
    checked,
    reason,
    onCheckedChange,
    onReasonChange,
}: {
    matches: SimilarityMatch[];
    checked: boolean;
    reason: string;
    onCheckedChange: (value: boolean) => void;
    onReasonChange: (value: string) => void;
}) {
    const helpId = useId();
    const length = reason.trim().length;
    const remaining = Math.max(0, SIMILARITY_OVERRIDE_MIN_LENGTH - length);

    return (
        <section className="my-4 rounded border border-amber-300 bg-amber-50 p-4 text-sm text-slate-800" aria-label="Similar tools">
            <h3 className="font-semibold">Potentially duplicate tools</h3>
            <p className="mt-1">The model identified substantial overlap. Review the matches and explain why your tool should be submitted.</p>
            <SimilarityMatches matches={matches} />
            <label className="mt-3 flex items-center gap-2">
                <input type="checkbox" checked={checked} onChange={(event) => onCheckedChange(event.target.checked)} />
                I reviewed these tools and want to submit anyway.
            </label>
            <label className="mt-3 block font-medium">
                Explain why your tool is different ({SIMILARITY_OVERRIDE_MIN_LENGTH}–{SIMILARITY_OVERRIDE_MAX_LENGTH} characters)
                <textarea className="mt-1 block w-full rounded border-slate-300" value={reason} onChange={(event) => onReasonChange(event.target.value)} minLength={SIMILARITY_OVERRIDE_MIN_LENGTH} maxLength={SIMILARITY_OVERRIDE_MAX_LENGTH} aria-describedby={helpId} rows={3} />
            </label>
            <p id={helpId} aria-live="polite" className="mt-1 text-slate-600">
                {remaining > 0
                    ? `${length} of ${SIMILARITY_OVERRIDE_MIN_LENGTH} characters. ${remaining} more ${remaining === 1 ? "character" : "characters"} required.`
                    : `${length} characters. Minimum reached.`}
                {" "}Leading and trailing spaces don&apos;t count.
            </p>
        </section>
    );
}
