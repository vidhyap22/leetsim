// SummaryPage.tsx
import "./styles/SummaryPage.css";

function safeArr<T>(v: unknown): T[] {
	return Array.isArray(v) ? (v as T[]) : [];
}
function safeStrArr(v: unknown): string[] {
	return safeArr<string>(v).filter((x) => typeof x === "string");
}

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

type Problem = { id: string | null; name: string; slug: string; url: string };

const BRAND_BLUE = "#357DED";

function scoreLabel(s: 1 | 2 | 3 | 4) {
	if (s === 4) return "4 (Excellent)";
	if (s === 3) return "3 (Good)";
	if (s === 2) return "2 (Mixed)";
	return "1 (Poor)";
}

function totalScore(r: EvalResponse | null): number {
	if (!r) return 0;
	const s = r.scores;
	return s.problem_solving + s.coding + s.communication + s.cs_fundamentals; // 4..16
}

function scoreColor(total: number): string {
	const t = Math.max(4, Math.min(16, total));
	const x = (t - 4) / 12;

	const red = { r: 231, g: 76, b: 60 };
	const yellow = { r: 241, g: 196, b: 15 };
	const green = { r: 46, g: 204, b: 113 };

	const lerp = (a: number, b: number, u: number) => Math.round(a + (b - a) * u);

	const c =
		x <= 0.5
			? { r: lerp(red.r, yellow.r, x / 0.5), g: lerp(red.g, yellow.g, x / 0.5), b: lerp(red.b, yellow.b, x / 0.5) }
			: { r: lerp(yellow.r, green.r, (x - 0.5) / 0.5), g: lerp(yellow.g, green.g, (x - 0.5) / 0.5), b: lerp(yellow.b, green.b, (x - 0.5) / 0.5) };

	return `rgb(${c.r}, ${c.g}, ${c.b})`;
}

function Chevron() {
	return (
		<span aria-hidden="true" className="summaryChevron">
			▶
		</span>
	);
}

function ScoreSection({ title, score, evidence }: { title: string; score: 1 | 2 | 3 | 4; evidence: unknown }) {
	const ev = safeStrArr(evidence);

	return (
		<details className="summaryDetails">
			<summary className="summarySummary summarySummaryRow">
				<span className="summarySummaryLeft">
					<Chevron />
					<span className="summarySummaryTitle">{title}</span>
				</span>

				<span className="summaryPill">{scoreLabel(score)}</span>
			</summary>

			<div className="summaryDetailsBody">
				{ev.length ? (
					<ul className="summaryList">
						{ev.map((e, i) => (
							<li key={i} className="summaryListItem">
								{e}
							</li>
						))}
					</ul>
				) : (
					<div className="summaryEmpty">No evidence returned.</div>
				)}
			</div>
		</details>
	);
}

function ListSection({ title, items }: { title: string; items: unknown }) {
	const arr = safeStrArr(items);

	return (
		<details className="summaryDetails">
			<summary className="summarySummary">
				<Chevron />
				<span>{title}</span>
			</summary>

			<div className="summaryDetailsBody">
				{arr.length ? (
					<ul className="summaryList">
						{arr.map((t, i) => (
							<li key={i} className="summaryListItem">
								{t}
							</li>
						))}
					</ul>
				) : (
					<div className="summaryEmpty">None returned.</div>
				)}
			</div>
		</details>
	);
}

export function SummaryPage(props: {
	problem: Problem | null;
	runCount: number;
	submitCount: number;

	evalLoading: boolean;
	evalError: string | null;
	evalResult: EvalResponse | null;
	evalRaw: string;

	onRetry: () => void;
	onBackHome: () => void;
	onNewInterview: () => void; // unused now
}) {
	const { problem, runCount, submitCount, evalLoading, evalError, evalResult, evalRaw, onRetry, onBackHome } = props;

	const title = problem ? (problem.id ? `${problem.id} - ${problem.name}` : problem.name) : "No problem";

	const total = totalScore(evalResult);
	const barColor = scoreColor(total);

	return (
		<div className="summaryRoot">
			<div className="summaryContent">
				<div className="summaryHeader">
					<div className="summaryH1">Interview Summary</div>
					<div className="summaryProblemTitle">{title}</div>
				</div>

				{evalLoading ? (
					<div className="summaryCard">
						<div className="summaryCardTitle">Grading…</div>
						<div className="summaryCardSub">Using transcript + submitted code + run/submit snapshots.</div>
					</div>
				) : evalError ? (
					<div className="summaryErrorCard">
						<div className="summaryCardTitle">Evaluation failed</div>
						<div className="summaryErrorText">{evalError}</div>

						<button className="summaryBtnLight" onClick={onRetry}>
							Retry
						</button>
					</div>
				) : evalResult ? (
					<>
						<div className="summaryCard summaryOverallCard">
							<div className="summaryOverallTop">
								<div className="summaryCardTitle">Overall signal</div>
								<div className="summaryOverallMeta">Total: {Math.max(4, Math.min(16, total))}/16</div>
							</div>

							<div className="summaryOverallSignal">{evalResult.overall_signal}</div>

							<div className="summaryOverallCounts">
								Runs: {runCount} • Submits: {submitCount}
							</div>

							<div className="summaryScoreBar" style={{ background: barColor }} />
						</div>

						<div className="summaryGrid">
							<ScoreSection title="Problem Solving" score={evalResult.scores.problem_solving} evidence={evalResult.evidence.problem_solving} />
							<ScoreSection title="Coding" score={evalResult.scores.coding} evidence={evalResult.evidence.coding} />
							<ScoreSection title="Communication" score={evalResult.scores.communication} evidence={evalResult.evidence.communication} />
							<ScoreSection title="CS Fundamentals" score={evalResult.scores.cs_fundamentals} evidence={evalResult.evidence.cs_fundamentals} />
						</div>

						<div className="summaryGrid summaryGridTop">
							<ListSection title="Strengths" items={evalResult.strengths} />
							<ListSection title="Weaknesses" items={evalResult.weaknesses} />
							<ListSection title="Recommendations" items={evalResult.recommendations} />
						</div>

						<details className="summaryDetails summaryGridTop">
							<summary className="summarySummary">Debug: raw JSON</summary>
							<pre className="summaryPre">{evalRaw}</pre>
						</details>
					</>
				) : (
					<div className="summaryEmpty">No evaluation yet.</div>
				)}

				<button className="summaryBtnPrimary" onClick={onBackHome}>
					Go back home
				</button>
			</div>
		</div>
	);
}
