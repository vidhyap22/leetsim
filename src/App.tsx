// App.tsx
import { useEffect, useRef, useState } from "react";

import "./App.css";
import { WelcomePage } from "./WelcomePage";
import { InterviewPage } from "./InterviewPage";
import { SummaryPage } from "./SummaryPage";

type Problem = { id: string | null; name: string; slug: string; url: string };
type InputMode = "voice" | "type";

type ReferenceSolution = {
	source: "leetcode";
	url: string;
	language: string;
	votes?: number;
	author?: string;
	title?: string;
	code: string;
};

type EvalResponse = {
	scores: {
		problem_solving: 1 | 2 | 3 | 4;
		coding: 1 | 2 | 3 | 4;
		communication: 1 | 2 | 3 | 4;
		cs_fundamentals: 1 | 2 | 3 | 4;
	};
	overall_signal: "Strong No Hire" | "No Hire" | "Hire" | "Strong Hire";
	strengths: string[];
	weaknesses: string[];
	evidence: {
		problem_solving: string[];
		coding: string[];
		communication: string[];
		cs_fundamentals: string[];
	};
	recommendations: string[];
};

// ------------------------------
// Normalize model payloads so UI never crashes
// ------------------------------
function asStringArray(v: any): string[] {
	if (!Array.isArray(v)) return [];
	return v.filter((x) => typeof x === "string");
}

function normalizeEvalPayload(raw: any): EvalResponse {
	const scores = raw?.scores ?? {};
	const evidence = raw?.evidence ?? {};
	const weaknesses = asStringArray(raw?.weaknesses?.length ? raw.weaknesses : raw?.weaknesses);

	return {
		scores: {
			problem_solving: (scores.problem_solving ?? 2) as 1 | 2 | 3 | 4,
			coding: (scores.coding ?? 2) as 1 | 2 | 3 | 4,
			communication: (scores.communication ?? 2) as 1 | 2 | 3 | 4,
			cs_fundamentals: (scores.cs_fundamentals ?? 2) as 1 | 2 | 3 | 4,
		},
		overall_signal: (raw?.overall_signal ?? "No Hire") as EvalResponse["overall_signal"],
		strengths: asStringArray(raw?.strengths),
		weaknesses,
		evidence: {
			problem_solving: asStringArray(evidence?.problem_solving),
			coding: asStringArray(evidence?.coding),
			communication: asStringArray(evidence?.communication),
			cs_fundamentals: asStringArray(evidence?.cs_fundamentals),
		},
		recommendations: asStringArray(raw?.recommendations),
	};
}

// ------------------------------
// Ask the SW/content script for the current editor code
// (SW replies with { ok, code, codeLen })
// ------------------------------
function fetchEditorCodeFromActiveTab(): Promise<string | null> {
	return new Promise((resolve) => {
		try {
			chrome.runtime.sendMessage({ type: "LC_GET_EDITOR_CODE" }, (resp) => {
				const err = chrome.runtime.lastError;
				if (err) {
					console.warn("[LC Mock Interview] LC_GET_EDITOR_CODE failed:", err.message);
					resolve(null);
					return;
				}

				const code = resp?.code;
				if (typeof code === "string" && code.trim().length > 0) resolve(code);
				else resolve(null);
			});
		} catch (e) {
			console.warn("[LC Mock Interview] LC_GET_EDITOR_CODE exception:", e);
			resolve(null);
		}
	});
}

export default function App() {
	// ------------------------------
	// Core UI state
	// ------------------------------
	const [mode, setMode] = useState<"home" | "interview" | "summary">("home");
	const [problem, setProblem] = useState<Problem | null>(null);

	const [inputMode, setInputMode] = useState<InputMode>("voice");

	const [evalLoading, setEvalLoading] = useState(false);
	const [evalError, setEvalError] = useState<string | null>(null);
	const [evalResult, setEvalResult] = useState<EvalResponse | null>(null);
	const [evalRaw, setEvalRaw] = useState<string>("");

	const [referenceSolutions, setReferenceSolutions] = useState<ReferenceSolution[]>([]);
	const referenceSolutionsRef = useRef<ReferenceSolution[]>([]);
	useEffect(() => {
		referenceSolutionsRef.current = referenceSolutions;
	}, [referenceSolutions]);

	const title = problem ? (problem.id ? `${problem.id} - ${problem.name}` : problem.name) : "No problem detected";

	// listen for messages
	useEffect(() => {
		const onMsg = (msg: any) => {
			// ---- problem messages
			if (msg?.type === "LC_NOT_ON_PROBLEM") {
				setProblem(null);
				return;
			}
			if (msg?.type === "LC_PROBLEM_CHANGED" && msg.problem) {
				setProblem(msg.problem);
				return;
			}

			// ---- eval messages
			if (msg?.type === "EVAL_STATUS") {
				if (msg.status === "running") {
					setEvalLoading(true);
					setEvalError(null);
				}
				return;
			}
			if (msg?.type === "EVAL_RESULT") {
				setEvalLoading(false);
				setEvalError(null);
				const normalized = normalizeEvalPayload(msg.payload);
				setEvalResult(normalized);
				try {
					setEvalRaw(JSON.stringify(msg.payload, null, 2));
				} catch {
					setEvalRaw(String(msg.payload));
				}
				return;
			}
			if (msg?.type === "EVAL_ERROR") {
				setEvalLoading(false);
				setEvalError(msg.error || "Evaluation failed");
				return;
			}

			// ---- reference solutions messages
			if (msg?.type === "TOP_SOLUTIONS_RESULT") {
				setReferenceSolutions(msg.payload || []);
				return;
			}
			if (msg?.type === "TOP_SOLUTIONS_ERROR") {
				setEvalError(msg.error || "Failed to fetch reference solutions");
				return;
			}
		};

		chrome.runtime.onMessage.addListener(onMsg);
		return () => chrome.runtime.onMessage.removeListener(onMsg);
	}, []);

	function sendEvaluateMessage(code: string) {
		if (!problem) {
			setEvalError("No problem detected; cannot evaluate.");
			return;
		}

		setEvalError(null);
		setEvalResult(null);
		setEvalRaw("");
		setEvalLoading(true);

		chrome.runtime.sendMessage(
			{
				type: "EVALUATE",
				payload: {
					problemTitle: title,
					problemUrl: problem.url,
					code,
					transcript: "",
					runCount: 0,
					submitCount: 0,
					runs: {},
					submits: {},
					language: "unknown",
					referenceSolutions: referenceSolutionsRef.current,
				},
			},
			() => void chrome.runtime.lastError,
		);
	}

	async function requestEvaluation(submittedCode: string | null) {
		if (!problem) {
			setEvalError("No problem detected; cannot evaluate.");
			return;
		}

		const direct = submittedCode?.trim() ?? "";
		if (direct.length >= 10) {
			sendEvaluateMessage(direct);
			return;
		}

		setEvalError(null);
		setEvalLoading(true);

		const fetched = (await fetchEditorCodeFromActiveTab())?.trim() ?? "";
		if (fetched.length < 10) {
			setEvalLoading(false);
			setEvalError(
				"No submitted code captured (or too short). Make sure the LeetCode interview tab is active and your solution is in the editor, then Retry.",
			);
			return;
		}

		sendEvaluateMessage(fetched);
	}

	function startInterview() {
		setEvalLoading(false);
		setEvalError(null);
		setEvalResult(null);
		setEvalRaw("");
		setMode("interview");
	}

	function endToSummary(submittedCode: string | null) {
		setMode("summary");
		void requestEvaluation(submittedCode);
	}

	// ---- Normal flow when active
	if (mode === "summary") {
		return (
			<SummaryPage
				problem={problem}
				runCount={0}
				submitCount={0}
				evalLoading={evalLoading}
				evalError={evalError}
				evalResult={evalResult}
				evalRaw={evalRaw}
				onRetry={() => void requestEvaluation(null)}
				onBackHome={() => setMode("home")}
				onNewInterview={startInterview}
			/>
		);
	}

	return (
		<div className="appRoot">
			{mode === "home" ? (
				<WelcomePage problem={problem} title={title} inputMode={inputMode} onChangeInputMode={setInputMode} onStart={startInterview} />
			) : (
				<InterviewPage
					problem={problem}
					inputMode={inputMode}
					onEndToHome={() => setMode("home")}
					onEndToSummary={(submittedCode) => endToSummary(submittedCode)}
				/>
			)}
		</div>
	);
}
