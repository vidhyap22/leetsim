// InterviewPage.tsx (FULL FIXED)
// Changes requested:
// - NO Start/Stop mic button
// - In voice mode: mic should be ON while timer is running
// - Stop mic when interview is paused (or ends)
// - If Chrome blocks auto-start, allow "click anywhere" (or Resume) to enable mic via user gesture
// - Make transcript box smaller so End Interview button isn't cut off (inline maxHeight)

import { useEffect, useMemo, useRef, useState } from "react";
import "./styles/InterviewPage.css";

type Problem = { id: string | null; name: string; slug: string; url: string };

type ChecklistKey =
	| "restate"
	| "clarify_io"
	| "edge_cases"
	| "clarifying_qs"
	| "bruteforce"
	| "optimized"
	| "explain_while"
	| "walkthrough"
	| "test_cases"
	| "reconfirm_complexity"
	| "submit";

type InputMode = "voice" | "type";

const DEFAULT_SECONDS = 15 * 60;

const CHECKLIST: Array<{
	section: "Before Coding" | "While Coding" | "After Coding";
	items: Array<{ key: ChecklistKey; label: string }>;
}> = [
	{
		section: "Before Coding",
		items: [
			{ key: "restate", label: "Restate problem in own words" },
			{ key: "clarify_io", label: "Clarify inputs, outputs, constraints" },
			{ key: "edge_cases", label: "Identify edge cases" },
			{ key: "clarifying_qs", label: "Ask clarifying questions" },
			{ key: "bruteforce", label: "Explain brute-force + time/space" },
			{ key: "optimized", label: "Explain optimized approach + time/space" },
		],
	},
	{
		section: "While Coding",
		items: [
			{ key: "explain_while", label: "Explain decisions while coding" },
			{ key: "walkthrough", label: "Walk through sample input" },
		],
	},
	{
		section: "After Coding",
		items: [
			{ key: "test_cases", label: "Test with cases (incl. edge cases)" },
			{ key: "reconfirm_complexity", label: "Reconfirm complexity" },
			{ key: "submit", label: "Submit solution" },
		],
	},
];

type RunSnap = { code: string | null; results: any };
type RunsDict = Record<number, RunSnap>;
type SubmitsDict = Record<number, RunSnap>;

// --- Web Speech typings (TS) ---
type SpeechRecognitionLike = {
	continuous: boolean;
	interimResults: boolean;
	lang: string;
	onresult: ((ev: any) => void) | null;
	onerror: ((ev: any) => void) | null;
	onend: (() => void) | null;
	onstart?: (() => void) | null;
	start: () => void;
	stop: () => void;
	abort?: () => void;
};

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
	const w = window as any;
	return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function pad2(n: number) {
	return n.toString().padStart(2, "0");
}
function formatMMSS(totalSeconds: number) {
	const s = Math.max(0, totalSeconds);
	const mm = Math.floor(s / 60);
	const ss = s % 60;
	return `${pad2(mm)}:${pad2(ss)}`;
}

function makeEmptyChecklist() {
	const obj: Record<ChecklistKey, boolean> = {
		restate: false,
		clarify_io: false,
		edge_cases: false,
		clarifying_qs: false,
		bruteforce: false,
		optimized: false,
		explain_while: false,
		walkthrough: false,
		test_cases: false,
		reconfirm_complexity: false,
		submit: false,
	};
	return obj;
}

type Props = {
	problem: Problem | null;
	inputMode: InputMode; // comes from WelcomePage; cannot change here
	onEndToHome: () => void;
	onEndToSummary: (submittedCode: string | null) => void;
};

export function InterviewPage({ problem, inputMode, onEndToHome, onEndToSummary }: Props) {
	const title = problem ? (problem.id ? `${problem.id} - ${problem.name}` : problem.name) : "No problem detected";

	// timer
	const [secondsLeft, setSecondsLeft] = useState<number>(DEFAULT_SECONDS);
	const [running, setRunning] = useState<boolean>(true);
	const tickRef = useRef<number | null>(null);

	// checklist
	const [checks, setChecks] = useState<Record<ChecklistKey, boolean>>(makeEmptyChecklist);

	// run/submit tracking
	const [runCount, setRunCount] = useState<number>(0);
	const [submitCount, setSubmitCount] = useState<number>(0);
	const [runs, setRuns] = useState<RunsDict>({});
	const [submits, setSubmits] = useState<SubmitsDict>({});

	// dedupe
	const seenEventIdsRef = useRef<Set<string>>(new Set());

	// typing state (only used if inputMode === "type")
	const [typedTranscript, setTypedTranscript] = useState<string>("");

	// speech
	const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
	const shouldBeListeningRef = useRef(false);
	const restartingRef = useRef(false);
	const restartTimerRef = useRef<number | null>(null);

	const [speechSupported] = useState(() => !!getSpeechRecognitionCtor());
	const [listening, setListening] = useState(false);
	const [speechError, setSpeechError] = useState<string | null>(null);
	const [finalTranscript, setFinalTranscript] = useState<string>("");
	const [interimTranscript, setInterimTranscript] = useState<string>("");

	// If Chrome blocks non-gesture start, we flip this to show hint and rely on user gesture
	const [needsUserGestureStart, setNeedsUserGestureStart] = useState<boolean>(false);

	const transcriptBoxRef = useRef<HTMLDivElement | null>(null);
	const typedBoxRef = useRef<HTMLTextAreaElement | null>(null);

	const progress = useMemo(() => {
		const keys = Object.keys(checks) as ChecklistKey[];
		const done = keys.filter((k) => checks[k]).length;
		return { done, total: keys.length };
	}, [checks]);

	function clearRestartTimer() {
		if (restartTimerRef.current) {
			window.clearTimeout(restartTimerRef.current);
			restartTimerRef.current = null;
		}
	}

	function safeAppendFinal(text: string) {
		const t = text.trim();
		if (!t) return;
		setFinalTranscript((prev) => (prev ? prev + " " + t : t));
	}

	function buildRecognizerIfNeeded(): SpeechRecognitionLike | null {
		if (!speechSupported) return null;

		const Ctor = getSpeechRecognitionCtor();
		if (!Ctor) return null;

		if (!recognitionRef.current) {
			const rec = new Ctor();
			rec.continuous = true;
			rec.interimResults = true;
			rec.lang = "en-US";

			rec.onstart = () => {
				setListening(true);
				setSpeechError(null);
			};

			rec.onresult = (event: any) => {
				let interim = "";
				let final = "";

				for (let i = event.resultIndex; i < event.results.length; i++) {
					const res = event.results[i];
					const text = res?.[0]?.transcript ?? "";
					if (res.isFinal) final += text;
					else interim += text;
				}

				if (final) {
					safeAppendFinal(final);
					setInterimTranscript("");
				} else {
					setInterimTranscript(interim);
				}
			};

			rec.onerror = (e: any) => {
				const err = e?.error ? String(e.error) : "unknown";
				setSpeechError(`Speech error: ${err}`);

				// Permission/user gesture related: stop trying automatically
				if (err === "not-allowed" || err === "service-not-allowed") {
					shouldBeListeningRef.current = false;
					restartingRef.current = false;
					clearRestartTimer();
					setListening(false);

					// next attempt must be user gesture
					setNeedsUserGestureStart(true);

					try {
						rec.stop();
					} catch {}
				}
			};

			rec.onend = () => {
				// Fires whenever recognition stops (including after silence)
				setListening(false);

				// Only auto-restart if we *want* to be listening, we're in voice mode, and interview is running.
				if (!shouldBeListeningRef.current) return;
				if (inputMode !== "voice") return;
				if (!running) return;

				if (restartingRef.current) return;
				restartingRef.current = true;

				clearRestartTimer();
				restartTimerRef.current = window.setTimeout(() => {
					restartingRef.current = false;

					if (!shouldBeListeningRef.current) return;
					if (inputMode !== "voice") return;
					if (!running) return;

					try {
						rec.start();
						// onstart will set listening true
					} catch (err: any) {
						console.error("[Speech] restart start() failed", err);
						setSpeechError(err?.message ? `Speech start failed: ${err.message}` : "Speech start failed");

						setNeedsUserGestureStart(true);
						setListening(false);

						shouldBeListeningRef.current = false;
					}
				}, 400);
			};

			recognitionRef.current = rec;
		}

		return recognitionRef.current;
	}

	function startSpeech(fromUserGesture: boolean) {
		setSpeechError(null);

		if (inputMode !== "voice") return;

		if (!speechSupported) {
			setSpeechError("Web Speech API not supported in this context.");
			return;
		}

		const rec = buildRecognizerIfNeeded();
		if (!rec) {
			setSpeechError("SpeechRecognition constructor not found.");
			return;
		}

		shouldBeListeningRef.current = true;
		restartingRef.current = false;
		clearRestartTimer();

		try {
			rec.start();
			setNeedsUserGestureStart(false);
		} catch (err: any) {
			console.error("[Speech] start() failed", err);

			const msg = err?.message ? String(err.message) : "Speech start failed";
			setSpeechError(`Speech start failed: ${msg}`);
			setListening(false);

			// If we didn't start from a user gesture, require one.
			if (!fromUserGesture) setNeedsUserGestureStart(true);
		}
	}

	function stopSpeech() {
		shouldBeListeningRef.current = false;
		restartingRef.current = false;
		clearRestartTimer();

		try {
			recognitionRef.current?.stop();
		} catch (err) {
			console.error("[Speech] stop() failed", err);
		}

		setListening(false);
		setInterimTranscript("");
	}

	function appendMarker(text: string) {
		if (inputMode === "type") {
			setTypedTranscript((prev) => (prev ? prev + text : text));
		} else {
			setFinalTranscript((prev) => (prev ? prev + text : text));
		}
	}

	function resetInterviewState() {
		setSecondsLeft(DEFAULT_SECONDS);
		setRunning(true);
		setChecks(makeEmptyChecklist());

		setFinalTranscript("");
		setInterimTranscript("");
		setTypedTranscript("");

		setRunCount(0);
		setSubmitCount(0);
		setRuns({});
		setSubmits({});

		seenEventIdsRef.current.clear();

		// Voice mode: we WANT mic on when running, but on mount it may be blocked without a gesture.
		// So set hint state, and effect below will try startSpeech(false).
		if (inputMode === "voice") {
			setNeedsUserGestureStart(true);
			stopSpeech();
		} else {
			setNeedsUserGestureStart(false);
			stopSpeech();
		}
	}

	// start fresh on mount
	useEffect(() => {
		resetInterviewState();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// stop mic on unmount
	useEffect(() => {
		return () => stopSpeech();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// timer loop
	useEffect(() => {
		if (tickRef.current) {
			window.clearInterval(tickRef.current);
			tickRef.current = null;
		}
		if (!running) return;

		tickRef.current = window.setInterval(() => {
			setSecondsLeft((prev) => (prev <= 0 ? 0 : prev - 1));
		}, 1000);

		return () => {
			if (tickRef.current) window.clearInterval(tickRef.current);
			tickRef.current = null;
		};
	}, [running]);

	useEffect(() => {
		if (secondsLeft === 0) setRunning(false);
	}, [secondsLeft]);

	// MIC POLICY: in voice mode, mic ON when running, OFF when paused/stopped.
	// This tries auto-start when running toggles true (may be blocked).
	useEffect(() => {
		if (inputMode !== "voice") return;

		if (running) startSpeech(false);
		else stopSpeech();

		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [running, inputMode]);

	// If mic needs user gesture, allow click-anywhere to start (no dedicated button)
	useEffect(() => {
		if (inputMode !== "voice") return;

		const onAnyClick = () => {
			if (!speechSupported) return;
			if (!running) return;
			if (!needsUserGestureStart) return;
			if (listening) return;

			startSpeech(true); // user gesture
		};

		window.addEventListener("click", onAnyClick, true);
		return () => window.removeEventListener("click", onAnyClick, true);

		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [inputMode, speechSupported, running, needsUserGestureStart, listening]);

	// auto-scroll transcript (voice)
	useEffect(() => {
		if (inputMode !== "voice") return;
		const el = transcriptBoxRef.current;
		if (!el) return;
		el.scrollTop = el.scrollHeight;
	}, [finalTranscript, interimTranscript, inputMode]);

	// auto-scroll typing box
	useEffect(() => {
		if (inputMode !== "type") return;
		const el = typedBoxRef.current;
		if (!el) return;
		el.scrollTop = el.scrollHeight;
	}, [typedTranscript, inputMode]);

	// extension messages (runs/submits/problem)
	useEffect(() => {
		const onMsg = (msg: any) => {
			if (msg?.type === "LC_RUN_CODE" || msg?.type === "LC_SUBMIT_CODE") {
				const eventId = msg?.payload?.eventId as string | undefined;
				if (eventId) {
					if (seenEventIdsRef.current.has(eventId)) return;
					seenEventIdsRef.current.add(eventId);
				}
			}

			if (msg?.type === "LC_RUN_CODE") {
				setRunCount((prev) => {
					const newCount = prev + 1;
					appendMarker(`\nRUN #${newCount}\n\n`);
					setRuns((prevRuns) => ({
						...prevRuns,
						[newCount]: { code: msg.payload?.code || null, results: null },
					}));
					return newCount;
				});
				return;
			}

			if (msg?.type === "LC_SUBMIT_CODE") {
				const submittedCode = msg.payload?.code || null;

				setSubmitCount((prev) => {
					const newCount = prev + 1;
					appendMarker(`\nSUBMIT #${newCount}\n`);
					setSubmits((prevSubmits) => ({
						...prevSubmits,
						[newCount]: { code: submittedCode, results: null },
					}));
					return newCount;
				});

				// navigate to summary (App will request evaluation)
				setTimeout(() => {
					setRunning(false);
					stopSpeech();
					onEndToSummary(submittedCode);
				}, 50);

				return;
			}
		};

		chrome.runtime.onMessage.addListener(onMsg);
		return () => chrome.runtime.onMessage.removeListener(onMsg);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [inputMode, onEndToSummary]);

	function toggleCheck(k: ChecklistKey) {
		setChecks((prev) => ({ ...prev, [k]: !prev[k] }));
	}

	function handleQuitToHome() {
		setRunning(false);
		stopSpeech();
		onEndToHome();
	}

	function getLatestCode(): string | null {
		for (let i = submitCount; i >= 1; i--) {
			const code = submits[i]?.code ?? null;
			if (code) return code;
		}
		for (let i = runCount; i >= 1; i--) {
			const code = runs[i]?.code ?? null;
			if (code) return code;
		}
		return null;
	}

	function handleEndInterviewToSummary() {
		setRunning(false);
		stopSpeech();
		onEndToSummary(getLatestCode());
	}

	function handleTogglePauseResumeClick() {
		// Click is a user gesture; if resuming in voice mode, start speech from user gesture.
		setRunning((r) => {
			const next = !r;

			if (inputMode === "voice") {
				if (next) startSpeech(true);
				else stopSpeech();
			}

			return next;
		});
	}

	return (
		<div className="interviewRoot" style={{ paddingBottom: 24 }}>
			{/* Header row */}
			<div className="interviewHeaderRow">
				<div className="interviewHeaderLeft">
					<button className="interviewBtnSmall" onClick={handleQuitToHome}>
						Quit
					</button>
				</div>

				<div className="interviewHeaderTimer">{formatMMSS(secondsLeft)}</div>

				<div className="interviewHeaderRight">
					<button className="interviewBtnSmall" onClick={handleTogglePauseResumeClick}>
						{running ? "Pause" : "Resume"}
					</button>
				</div>
			</div>

			<h2 className="interviewTitle">{title}</h2>
			<div className="interviewStatsLine">
				Checklist: {progress.done}/{progress.total} • Runs: {runCount} • Submits: {submitCount}
			</div>

			{/* Transcript / Notes */}
			<div className="interviewCard">
				<div className="interviewTopRow">
					<div className="interviewCardTitle">Transcript / Notes</div>

					{/* Status only; no mic buttons */}
					{inputMode === "voice" ? (
						<div style={{ display: "flex", gap: 8, alignItems: "center" }}>
							<span style={{ fontSize: 12, opacity: 0.8 }}>
								{speechSupported ? (listening ? "Listening…" : "Not listening") : "No speech support"}
							</span>
						</div>
					) : null}
				</div>

				{inputMode === "voice" ? (
					<>
						{speechError ? (
							<div className="interviewErrorBox">
								<span className="interviewErrorStrong">Error:</span> {speechError}
							</div>
						) : null}

						{/* If blocked, show a hint (no mic button) */}
						{speechSupported && needsUserGestureStart && running && !listening ? (
							<div className="interviewErrorBox" style={{ opacity: 0.9 }}>
								<span className="interviewErrorStrong">Mic:</span> Voice input will start when you click <b>Resume</b> (or click anywhere in the
								panel).
							</div>
						) : null}

						<div ref={transcriptBoxRef} className="interviewTranscriptBox" style={{ maxHeight: 160 }}>
							{finalTranscript || interimTranscript ? (
								<>
									<span>{finalTranscript}</span>
									{interimTranscript ? <span className="interviewInterim">{interimTranscript}</span> : null}
								</>
							) : (
								<span className="interviewTranscriptPlaceholder">Start speaking — your transcript will appear here.</span>
							)}
						</div>
					</>
				) : (
					<textarea
						ref={typedBoxRef}
						className="interviewTextarea"
						value={typedTranscript}
						onChange={(e) => setTypedTranscript(e.target.value)}
						placeholder={`Type as if you're speaking.\n\nRUN #i\nSUBMIT #i will also be inserted automatically when you Run/Submit.`}
					/>
				)}
			</div>

			{/* Checklist */}
			<div className="interviewChecklistGrid">
				{CHECKLIST.map((section) => (
					<div key={section.section} className="interviewSectionCard">
						<div className="interviewSectionTitle">{section.section}</div>
						<div className="interviewSectionItems">
							{section.items.map((it) => (
								<label key={it.key} className="interviewCheckItem">
									<input type="checkbox" checked={checks[it.key]} onChange={() => toggleCheck(it.key)} />
									<span>{it.label}</span>
								</label>
							))}
						</div>
					</div>
				))}
			</div>

			<button className="interviewEndBtn" onClick={handleEndInterviewToSummary}>
				End interview
			</button>
		</div>
	);
}
