"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Container } from "@/components/Container";
import { PackageIconPreview } from "@/components/PackageIconPreview";
import { FadeIn, SlideIn } from "@/components/animations";
import type { Features } from "@/lib/tool-validation";
import type { SimilarityCheck } from "@/lib/tool-similarity";
import { useSupabase } from "@/lib/useSupabase";

interface Contributor {
    name: string;
    url?: string;
}

interface Category {
    id: number;
    name: string;
}

interface ToolIdea {
    id: string;
    title: string;
    description: string;
}

type CspException = string | { domain: string; exceptionReason: string };

interface ToolIntake {
    id: string;
    package_name: string;
    version: string;
    display_name: string;
    description: string;
    license: string;
    icon: string | null;
    contributors: Contributor[];
    csp_exceptions: Record<string, CspException[]> | null;
    features: Features | null;
    mcp_enabled: boolean;
    configurations: {
        repository?: string;
        website?: string;
        funding?: string;
        readmeUrl?: string;
    };
    submitted_by: string | null;
    status: string;
    validation_warnings: string[] | null;
    similarity_check: SimilarityCheck | null;
    similarity_override_reason: string | null;
    reviewer_notes: string | null;
    reviewed_by: string | null;
    reviewed_at: string | null;
    review_history?: { version: string; status: string; reviewer_notes: string | null; reviewed_at: string }[];
    conversion_receipt?: { version: string } | null;
    created_at: string;
    updated_at: string;
    categories?: Category[];
    tool_idea?: ToolIdea | null;
}

type StatusFilter = "all" | "pending_review" | "approved" | "rejected" | "needs_changes";

export default function AdminToolIntakesPage() {
    const { supabase } = useSupabase();
    const [intakes, setIntakes] = useState<ToolIntake[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [statusFilter, setStatusFilter] = useState<StatusFilter>("pending_review");
    const [selectedIntake, setSelectedIntake] = useState<ToolIntake | null>(null);
    const [reviewNotes, setReviewNotes] = useState("");
    const [actionLoading, setActionLoading] = useState(false);
    const [isAdmin, setIsAdmin] = useState(false);
    const [authToken, setAuthToken] = useState<string>("");
    const [npmVersion, setNpmVersion] = useState<{ id: string; version?: string; error?: string } | null>(null);
    const [workflowNotice, setWorkflowNotice] = useState<{ message?: string; url?: string } | null>(null);
    const [indexing, setIndexing] = useState(false);
    const [indexMessage, setIndexMessage] = useState("");

    async function refreshSimilarityIndex() {
        if (!authToken || indexing) return;
        setIndexing(true);
        setIndexMessage("Refreshing similarity index...");
        let indexed = 0;
        try {
            for (let batch = 0; batch < 100; batch++) {
                const response = await fetch("/api/admin/similarity-index", {
                    method: "POST",
                    headers: { Authorization: `Bearer ${authToken}` },
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || "Index refresh failed");
                indexed += result.indexed;
                setIndexMessage(`Indexed ${indexed} tools...`);
                if (!result.hasMore) {
                    setIndexMessage(`Similarity index is current; indexed ${indexed} tools.`);
                    return;
                }
            }
            setIndexMessage(`Indexed ${indexed} tools. Run refresh again to continue.`);
        } catch (error) {
            setIndexMessage(error instanceof Error ? error.message : "Index refresh failed");
        } finally {
            setIndexing(false);
        }
    }
    const refreshIntakes = async (token: string) => {
        try {
            const statusParam = statusFilter !== "all" ? statusFilter : "";
            const response = await fetch(`/api/admin/tool-intakes?status=${statusParam}`, {
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            });

            if (!response.ok) {
                throw new Error("Failed to fetch tool intakes");
            }

            const { data } = await response.json();
            setIntakes(data || []);
        } catch (err) {
            console.error("Error fetching intakes:", err);
            setError("Failed to load tool intake requests");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (!supabase) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setIsAdmin(false);
            setLoading(false);
            return;
        }

        async function initPage() {
            try {
                const {
                    data: { session },
                } = await supabase!.auth.getSession();

                if (!session) {
                    setIsAdmin(false);
                    return;
                }

                if (session.access_token) {
                    setAuthToken(session.access_token);
                    sessionStorage.setItem("supabaseToken", session.access_token);

                    // Fetch intakes using API
                    const statusParam = statusFilter !== "all" ? statusFilter : "";
                    const response = await fetch(`/api/admin/tool-intakes?status=${statusParam}`, {
                        headers: {
                            Authorization: `Bearer ${session.access_token}`,
                        },
                    });

                    if (response.ok) {
                        const { data } = await response.json();
                        setIntakes(data || []);
                        setIsAdmin(true);
                    } else {
                        setIsAdmin(false);
                    }
                }
            } catch (err) {
                console.error("Error initializing admin page:", err);
                setIsAdmin(false);
            } finally {
                setLoading(false);
            }
        }

        initPage();
    }, [statusFilter, supabase]);

    const selectedId = selectedIntake?.id;
    useEffect(() => {
        if (!selectedId || !authToken) return;
        const controller = new AbortController();
        async function checkNpmVersion(intakeId: string) {
            try {
                const response = await fetch(`/api/admin/tool-intakes?latestFor=${encodeURIComponent(intakeId)}`, {
                    headers: { Authorization: `Bearer ${authToken}` },
                    signal: controller.signal,
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error);
                if (!controller.signal.aborted) setNpmVersion({ id: intakeId, version: data.version });
            } catch {
                if (!controller.signal.aborted) setNpmVersion({ id: intakeId, error: "Could not check the latest version on npm." });
            }
        }
        void checkNpmVersion(selectedId);
        return () => controller.abort();
    }, [selectedId, authToken]);

    async function handleReviewAction(intake: ToolIntake, action: "approve" | "reject" | "needs_changes" | "review_version", version = intake.version) {
        if (!authToken) return;

        setError(null);
        setWorkflowNotice(null);
        setActionLoading(true);
        try {
            const response = await fetch("/api/admin/tool-intakes", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${authToken}`,
                },
                body: JSON.stringify({
                    intakeId: intake.id,
                    action,
                    version,
                    revision: intake.updated_at,
                    reviewerNotes: reviewNotes,
                }),
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || "Failed to update intake");
            }

            // Refresh the list
            if (action === "review_version" && statusFilter !== "pending_review") setStatusFilter("pending_review");
            else await refreshIntakes(authToken);
            setSelectedIntake(null);
            setReviewNotes("");
        } catch (err) {
            console.error("Error updating intake:", err);
            setError(err instanceof Error ? err.message : "Failed to update intake");
        } finally {
            setActionLoading(false);
        }
    }

    async function handleConvertToTool(intake: ToolIntake) {
        if (!authToken) return;

        setError(null);
        setWorkflowNotice(null);
        setActionLoading(true);
        try {
            const response = await fetch("/api/admin/tool-intakes/convert", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${authToken}`,
                },
                body: JSON.stringify({ intakeId: intake.id, version: intake.version, revision: intake.updated_at }),
            });

            const data = await response.json();
            if (data.warning || (!response.ok && data.workflowUrl)) {
                setWorkflowNotice({ message: data.warning, url: data.workflowUrl });
            }

            if (!response.ok) {
                throw new Error(data.error || "Failed to convert intake to tool");
            }

            // Refresh the list
            await refreshIntakes(authToken);
            setSelectedIntake(null);
        } catch (err) {
            console.error("Error converting intake:", err);
            setError(err instanceof Error ? err.message : "Failed to convert intake to tool");
        } finally {
            setActionLoading(false);
        }
    }

    const getStatusBadge = (status: string) => {
        const styles: Record<string, string> = {
            pending_review: "bg-yellow-100 text-yellow-800",
            approved: "bg-green-100 text-green-800",
            rejected: "bg-red-100 text-red-800",
            needs_changes: "bg-orange-100 text-orange-800",
            converted_to_tool: "bg-blue-100 text-blue-800",
        };
        return styles[status] || "bg-gray-100 text-gray-800";
    };

    if (loading) {
        return (
            <main>
                <Container className="mt-16 sm:mt-32">
                    <div className="text-center">
                        <div className="inline-block h-8 w-8 animate-spin rounded-full border-4 border-solid border-blue-600 border-r-transparent"></div>
                        <p className="mt-4 text-slate-600">Loading tool intakes...</p>
                    </div>
                </Container>
            </main>
        );
    }

    if (!isAdmin) {
        return (
            <main>
                <Container className="mt-16 sm:mt-32">
                    <div className="text-center">
                        <svg className="mx-auto h-12 w-12 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                            />
                        </svg>
                        <h2 className="mt-4 text-xl font-semibold text-slate-900">Access Denied</h2>
                        <p className="mt-2 text-slate-600">You need admin privileges to access this page.</p>
                        <Link href="/dashboard" className="mt-4 inline-block text-blue-600 hover:text-blue-800">
                            ← Back to Dashboard
                        </Link>
                    </div>
                </Container>
            </main>
        );
    }

    return (
        <main>
            <Container className="mt-8 sm:mt-16 pb-16">
                <FadeIn direction="up" delay={0.2}>
                    <div className="mx-auto max-w-6xl">
                        {/* Back button */}
                        <Link href="/dashboard" className="inline-flex items-center gap-2 text-blue-600 hover:text-purple-600 transition-colors mb-8">
                            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                            </svg>
                            Back to Dashboard
                        </Link>

                        {/* Page Header */}
                        <div className="mb-8">
                            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Tool Intake Review</h1>
                            <p className="mt-4 text-lg text-slate-600">Review and manage tool submission requests from the community.</p>
                        </div>

                        {(error || workflowNotice?.message) && (
                            <div role="alert" className={`mb-6 rounded-lg border p-4 text-sm ${error ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                                <p>{error || workflowNotice?.message}</p>
                                {workflowNotice?.url?.startsWith("https://github.com/PowerPlatformToolBox/tool-management/actions/runs/") && (
                                    <a className="mt-1 inline-block underline" href={workflowNotice.url}>View conversion workflow</a>
                                )}
                            </div>
                        )}

                        {/* Filter Tabs */}
                        <SlideIn direction="up" delay={0.3}>
                            <div className="mb-4">
                                <button type="button" onClick={refreshSimilarityIndex} disabled={indexing || !authToken} className="text-sm font-medium text-blue-700 underline disabled:opacity-50">
                                    {indexing ? "Refreshing similarity index..." : "Refresh similarity index"}
                                </button>
                                {indexMessage && <p role="status" className="mt-1 text-sm text-slate-600">{indexMessage}</p>}
                            </div>
                            <div className="mb-6 flex flex-wrap gap-2">
                                {(["all", "pending_review", "approved", "rejected", "needs_changes"] as StatusFilter[]).map((status) => (
                                    <button
                                        key={status}
                                        onClick={() => setStatusFilter(status)}
                                        className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                                            statusFilter === status ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                        }`}
                                    >
                                        {status === "all" ? "All" : status.replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase())}
                                    </button>
                                ))}
                            </div>
                        </SlideIn>

                        {/* Intakes List */}
                        <SlideIn direction="up" delay={0.4}>
                            <div className="space-y-4">
                                {intakes.length === 0 ? (
                                    <div className="card p-8 text-center">
                                        <svg className="mx-auto h-12 w-12 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path
                                                strokeLinecap="round"
                                                strokeLinejoin="round"
                                                strokeWidth={2}
                                                d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"
                                            />
                                        </svg>
                                        <p className="mt-4 text-slate-600">No tool intake requests found.</p>
                                    </div>
                                ) : (
                                    intakes.map((intake) => (
                                        <div key={intake.id} className="card p-6">
                                            <div className="flex items-start justify-between">
                                                <div className="flex-1">
                                                    <div className="flex items-center gap-3 mb-2">
                                                        <h3 className="text-lg font-semibold text-slate-900">{intake.display_name}</h3>
                                                        <span className={`px-2 py-1 text-xs font-medium rounded-full ${getStatusBadge(intake.status)}`}>{intake.status.replace(/_/g, " ")}</span>
                                                    </div>
                                                    <p className="text-sm text-slate-600 mb-2">{intake.description}</p>
                                                    {intake.similarity_check?.status === "incomplete" && (
                                                        <div role="alert" className="my-2 rounded border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
                                                            <strong>Similarity check incomplete — manual review required.</strong>
                                                            <p>{intake.similarity_check.failures.map((failure) => `${failure.stage}: ${failure.code}`).join(", ")}</p>
                                                        </div>
                                                    )}
                                                    {intake.similarity_override_reason && (
                                                        <div className="my-2 rounded border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
                                                            <strong>Similarity override submitted</strong>
                                                            <p className="whitespace-pre-wrap">{intake.similarity_override_reason}</p>
                                                        </div>
                                                    )}
                                                    {intake.similarity_check && intake.similarity_check.matches.length > 0 && (
                                                        <div className="my-2 text-sm">
                                                            <strong>Similarity matches:</strong>
                                                            <ul className="list-inside list-disc">
                                                                {intake.similarity_check.matches.map((match) => (
                                                                    <li key={match.id}>
                                                                        <Link href={`/tools/${encodeURIComponent(match.id)}`} className="text-blue-700 underline">{match.name}</Link>
                                                                        {" — "}{(match.probability * 100).toFixed(1)}% model-estimated duplicate probability
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        </div>
                                                    )}
                                                    {intake.tool_idea && (
                                                        <div className="mb-3 border-l-2 border-blue-500 bg-blue-50 px-3 py-2 text-sm">
                                                            <strong className="text-blue-900">Community idea:</strong> <span className="text-blue-800">{intake.tool_idea.title}</span>
                                                            <p className="mt-1 text-xs text-blue-700">{intake.tool_idea.description}</p>
                                                        </div>
                                                    )}
                                                    <div className="flex flex-wrap gap-4 text-xs text-slate-500">
                                                        <span>
                                                            <strong>Package:</strong> {intake.package_name}
                                                        </span>
                                                        <span>
                                                            <strong>Version:</strong> {intake.version}
                                                        </span>
                                                        <span>
                                                            <strong>License:</strong> {intake.license}
                                                        </span>
                                                        <span>
                                                            <strong>Submitted:</strong> {new Date(intake.created_at).toLocaleDateString()}
                                                        </span>
                                                    </div>
                                                    {intake.categories && intake.categories.length > 0 && (
                                                        <div className="mt-2 flex flex-wrap gap-1">
                                                            {intake.categories.map((cat) => (
                                                                <span key={cat.id} className="px-2 py-0.5 bg-slate-100 text-slate-600 text-xs rounded">
                                                                    {cat.name}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    )}
                                                    {intake.validation_warnings && intake.validation_warnings.length > 0 && (
                                                        <div className="mt-3 p-2 bg-yellow-50 border border-yellow-200 rounded text-xs">
                                                            <strong className="text-yellow-800">Warnings:</strong>
                                                            <ul className="list-disc list-inside text-yellow-700 mt-1">
                                                                {intake.validation_warnings.map((warning, idx) => (
                                                                    <li key={idx}>{warning}</li>
                                                                ))}
                                                            </ul>
                                                        </div>
                                                    )}
                                                    {intake.reviewer_notes && (
                                                        <div className="mt-3 p-2 bg-slate-50 border border-slate-200 rounded text-xs">
                                                            <strong className="text-slate-700">Reviewer Notes:</strong>
                                                            <p className="text-slate-600 mt-1">{intake.reviewer_notes}</p>
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="ml-4">
                                                    <button
                                                        onClick={() => {
                                                            setNpmVersion(null);
                                                            setReviewNotes("");
                                                            setSelectedIntake(selectedIntake?.id === intake.id ? null : intake);
                                                        }}
                                                        disabled={actionLoading}
                                                        className="px-3 py-1.5 text-sm font-medium text-blue-600 hover:text-blue-800 transition-colors"
                                                    >
                                                        {selectedIntake?.id === intake.id ? "Close" : "Review"}
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Review Panel */}
                                            {selectedIntake?.id === intake.id && (
                                                <div className="mt-4 pt-4 border-t border-slate-200">
                                                    <h4 className="font-medium text-slate-900 mb-3">Review Actions</h4>
                                                    <div className="mb-4 space-y-2 rounded border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
                                                        <p>{intake.status === "approved" ? "Approved version" : "Intake version"}: <strong>{intake.version || "Missing"}</strong></p>
                                                        {npmVersion?.id === intake.id && npmVersion.version ? (
                                                            <p>Latest on npm: <strong>{npmVersion.version}</strong></p>
                                                        ) : (
                                                            <p>{npmVersion?.id === intake.id ? npmVersion.error : "Checking the latest version on npm..."}</p>
                                                        )}
                                                        {npmVersion?.id === intake.id && npmVersion.version && npmVersion.version !== intake.version &&
                                                            !intake.conversion_receipt && ["approved", "pending_review", "needs_changes"].includes(intake.status) && (
                                                            <>
                                                                <p>Selecting another version sends it to Pending Review. The existing approval does not carry over.</p>
                                                                <button
                                                                    onClick={() => handleReviewAction(intake, "review_version", npmVersion.version)}
                                                                    disabled={actionLoading}
                                                                    className="rounded border border-blue-600 px-3 py-1.5 font-medium text-blue-700 disabled:opacity-50"
                                                                >
                                                                    {`Review ${npmVersion.version}`}
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                    {!!intake.review_history?.length && (
                                                        <details className="mb-4 text-sm text-slate-700">
                                                            <summary className="cursor-pointer font-medium">Previous reviews</summary>
                                                            <ul className="ml-4 mt-2 list-disc space-y-2">
                                                                {intake.review_history.map((review, index) => (
                                                                    <li key={`${review.reviewed_at}-${index}`}>
                                                                        {review.version}: {review.status.replaceAll("_", " ")} ({new Date(review.reviewed_at).toLocaleDateString()})
                                                                        {review.reviewer_notes && <p className="whitespace-pre-wrap">{review.reviewer_notes}</p>}
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        </details>
                                                    )}
                                                    {intake.version ? (
                                                        <PackageIconPreview packageName={intake.package_name} version={intake.version} />
                                                    ) : (
                                                        <p role="alert" className="mb-4 text-sm text-red-700">The submitted version is missing; the original package icon cannot be previewed.</p>
                                                    )}

                                                    {/* Package Details */}
                                                    {intake.tool_idea && (
                                                        <div className="mb-4 border border-blue-200 bg-blue-50 p-3 text-sm">
                                                            <strong className="text-blue-900">Linked tool idea: {intake.tool_idea.title}</strong>
                                                            <p className="mt-1 text-blue-800">{intake.tool_idea.description}</p>
                                                        </div>
                                                    )}
                                                    <div className="mb-4 grid grid-cols-2 gap-4 text-sm">
                                                        <div>
                                                            <strong className="text-slate-700">Contributors:</strong>
                                                            <ul className="text-slate-600 mt-1">
                                                                {intake.contributors && intake.contributors.length > 0 ? (
                                                                    intake.contributors.map((contrib, idx) => (
                                                                        <li key={idx}>
                                                                            {contrib.name}
                                                                            {contrib.url && (
                                                                                <a href={contrib.url} target="_blank" rel="noopener noreferrer" className="ml-1 text-blue-600 hover:underline">
                                                                                    (link)
                                                                                </a>
                                                                            )}
                                                                        </li>
                                                                    ))
                                                                ) : (
                                                                    <li className="text-slate-400">No contributors listed</li>
                                                                )}
                                                            </ul>
                                                        </div>
                                                        <div>
                                                            <strong className="text-slate-700">Links:</strong>
                                                            <ul className="text-slate-600 mt-1">
                                                                {intake.configurations.repository && (
                                                                    <li>
                                                                        <a href={intake.configurations.repository} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                                                                            Repository
                                                                        </a>
                                                                    </li>
                                                                )}
                                                                {intake.configurations.website && (
                                                                    <li>
                                                                        <a href={intake.configurations.website} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                                                                            Website
                                                                        </a>
                                                                    </li>
                                                                )}
                                                                {intake.configurations.readmeUrl && (
                                                                    <li>
                                                                        <a href={intake.configurations.readmeUrl} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                                                                            README
                                                                        </a>
                                                                    </li>
                                                                )}
                                                                <li>
                                                                    <a
                                                                        href={`https://www.npmjs.com/package/${intake.package_name}`}
                                                                        target="_blank"
                                                                        rel="noopener noreferrer"
                                                                        className="text-blue-600 hover:underline"
                                                                    >
                                                                        npm Package
                                                                    </a>
                                                                </li>
                                                            </ul>
                                                        </div>
                                                    </div>

                                                    {/* Features Section */}
                                                    <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded text-sm">
                                                        <strong className="text-blue-900">Features:</strong>
                                                        <ul className="text-blue-800 mt-1 space-y-1">
                                                            {intake.features?.multiConnection && (
                                                                <li>
                                                                    <span className="font-medium">Multi-Connection:</span> {intake.features.multiConnection}
                                                                </li>
                                                            )}
                                                            {intake.features?.connectionRequirement && (
                                                                <li>
                                                                    <span className="font-medium">Connection Requirement:</span> {intake.features.connectionRequirement}
                                                                </li>
                                                            )}
                                                            {intake.features?.minAPI && (
                                                                <li>
                                                                    <span className="font-medium">Min API:</span> {intake.features.minAPI}
                                                                </li>
                                                            )}
                                                            {intake.features?.enabledForPowerPlatformAPI !== undefined && (
                                                                <li>
                                                                    <span className="font-medium">Enabled For Power Platform API:</span> {intake.features.enabledForPowerPlatformAPI ? "Yes" : "No"}
                                                                </li>
                                                            )}
                                                            <li>
                                                                <span className="font-medium">MCP Enabled:</span> {intake.mcp_enabled ? "Yes" : "No"}
                                                            </li>
                                                        </ul>
                                                    </div>

                                                    {/* CSP Exceptions Section */}
                                                    {intake.csp_exceptions && Object.keys(intake.csp_exceptions).length > 0 && (
                                                        <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded text-sm">
                                                            <strong className="text-amber-900">CSP Exceptions Requested:</strong>
                                                            <div className="text-amber-800 mt-2 space-y-2">
                                                                {Object.entries(intake.csp_exceptions).map(([directive, values]) => (
                                                                    <div key={directive}>
                                                                        <span className="font-medium">{directive}:</span>
                                                                        <ul className="list-disc list-inside ml-4 mt-1">
                                                                            {values.map((value, idx) => (
                                                                                <li key={idx} className="font-mono text-xs">
                                                                                    {typeof value === "string" ? value : (
                                                                                        <>
                                                                                            {value.domain}
                                                                                            <p className="font-sans mt-1 whitespace-pre-wrap">
                                                                                                <strong>Reason:</strong> {value.exceptionReason}
                                                                                            </p>
                                                                                        </>
                                                                                    )}
                                                                                </li>
                                                                            ))}
                                                                        </ul>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    )}

                                                    {/* Review Notes */}
                                                    <div className="mb-4">
                                                        <label htmlFor="reviewNotes" className="block text-sm font-medium text-slate-700 mb-1">
                                                            Review Notes
                                                        </label>
                                                        <textarea
                                                            id="reviewNotes"
                                                            value={reviewNotes}
                                                            onChange={(e) => setReviewNotes(e.target.value)}
                                                            placeholder="Add notes about your review decision..."
                                                            rows={3}
                                                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                                                        />
                                                    </div>

                                                    {/* Action Buttons */}
                                                    <div className="flex flex-wrap gap-3">
                                                        {intake.status === "approved" ? (
                                                            <button
                                                                onClick={() => handleConvertToTool(intake)}
                                                                disabled={actionLoading || !intake.version}
                                                                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
                                                            >
                                                                {actionLoading ? "Processing..." : intake.conversion_receipt ? `Finalize ${intake.version}` : `Convert approved ${intake.version}`}
                                                            </button>
                                                        ) : intake.status !== "converted_to_tool" && (
                                                            <>
                                                                <button
                                                                    onClick={() => handleReviewAction(intake, "approve")}
                                                                    disabled={actionLoading}
                                                                    className="px-4 py-2 text-sm font-medium text-white bg-green-600 rounded-lg hover:bg-green-700 disabled:opacity-50 transition-colors"
                                                                >
                                                                    {actionLoading ? "Processing..." : "✓ Approve"}
                                                                </button>
                                                                <button
                                                                    onClick={() => handleReviewAction(intake, "needs_changes")}
                                                                    disabled={actionLoading}
                                                                    className="px-4 py-2 text-sm font-medium text-white bg-orange-600 rounded-lg hover:bg-orange-700 disabled:opacity-50 transition-colors"
                                                                >
                                                                    {actionLoading ? "Processing..." : "⚠ Request Changes"}
                                                                </button>
                                                                <button
                                                                    onClick={() => handleReviewAction(intake, "reject")}
                                                                    disabled={actionLoading}
                                                                    className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors"
                                                                >
                                                                    {actionLoading ? "Processing..." : "✕ Reject"}
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    ))
                                )}
                            </div>
                        </SlideIn>
                    </div>
                </FadeIn>
            </Container>
        </main>
    );
}
