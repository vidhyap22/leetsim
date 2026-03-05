const LEETCODE_URL = "https://leetcode.com/problemset/";
const GITHUB_MODELS_ENDPOINT = "https://models.github.ai/inference/chat/completions";
const DEFAULT_MODEL = "openai/gpt-4.1";

const CONTENT_SCRIPT_FILE = "content.js";
const SIDE_PANEL_PATH = "index.html";

// ------------------------
// Types
// ------------------------
type Problem = {
	id: string | null;
	name: string;
	slug: string;
	url: string;
	description?: string | null;
};

type RunsDict = Record<number, { code: string | null; results: any }>;
type SubmitsDict = Record<number, { code: string | null; results: any }>;

type ReferenceSolution = {
	source: "leetcode";
	url: string;
	language: string;
	votes?: number;
	author?: string;
	title?: string;
	code: string;
};

type EvalRequest = {
	model?: string;
	problemTitle: string;
	problemUrl?: string;
	problemDescription?: string;

	submitVerdict?: string;
	submitPassedAllTests?: boolean;

	code: string;
	transcript: string;

	runCount?: number;
	submitCount?: number;
	runs?: RunsDict;
	submits?: SubmitsDict;

	language?: string;
	referenceSolutions?: ReferenceSolution[];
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
	checklist_inferred?: Partial<Record<string, boolean>>;
	recommendations: string[];
};

type IncomingMessage =
	| { type: "LC_PROBLEM_CHANGED"; problem: Problem }
	| { type: "LC_NOT_ON_PROBLEM" }
	| { type: "LC_RUN_CODE"; payload: any }
	| { type: "LC_SUBMIT_CODE"; payload: any }
	| {
			type: "LC_SUBMIT_RESULT";
			payload: { url: string; verdict: string; passedAllTests: boolean; ts: number; rawText?: string | null };
	  }
	| { type: "PANEL_READY" }
	| { type: "PANEL_CLOSED" }
	| { type: "EVALUATE"; payload: EvalRequest }
	| { type: "FETCH_TOP_SOLUTIONS"; payload: { language: string; limit?: number } }
	| { type: "LC_GET_EDITOR_CODE" }
	| { type: "LC_WHOAMI" }
	| { type: "LC_GET_SESSION_TAB" }
	| { type: "GET_ACTIVE_TAB" }
	| { type: "FOCUS_SESSION_TAB" }
	| { type: string; [k: string]: any };

// ------------------------
// Session state
// ------------------------
let sessionTabId: number | null = null;
let sessionWindowId: number | null = null;

function senderTabId(sender: chrome.runtime.MessageSender): number | null {
	return sender?.tab?.id ?? null;
}

function isFromSessionTab(sender: chrome.runtime.MessageSender): boolean {
	const sid = senderTabId(sender);
	return !!sid && sid === sessionTabId;
}

function broadcastToPanel(msg: any) {
	try {
		chrome.runtime.sendMessage(msg, () => void chrome.runtime.lastError);
	} catch {
		// ignore
	}
}

async function setSession(tabId: number | null, windowId: number | null) {
	sessionTabId = tabId;
	sessionWindowId = windowId;
	await chrome.storage.session.set({ sessionTabId: tabId, sessionWindowId: windowId });
	broadcastToPanel({ type: "SESSION_TAB_CHANGED", tabId });
	void broadcastActiveTab();
}

async function loadSessionFromStorage(): Promise<void> {
	try {
		const { sessionTabId: storedId, sessionWindowId: storedWid } = await chrome.storage.session.get({
			sessionTabId: null,
			sessionWindowId: null,
		});

		sessionTabId = typeof storedId === "number" ? storedId : null;
		sessionWindowId = typeof storedWid === "number" ? storedWid : null;
	} catch {
		sessionTabId = null;
		sessionWindowId = null;
	}
}

// ------------------------
// Active tab broadcast
// ------------------------
async function broadcastActiveTab() {
	try {
		const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
		const t = tabs?.[0] ?? null;
		broadcastToPanel({ type: "ACTIVE_TAB_CHANGED", tabId: t?.id ?? null, url: t?.url ?? null });
	} catch {
		broadcastToPanel({ type: "ACTIVE_TAB_CHANGED", tabId: null, url: null });
	}
}

chrome.tabs.onActivated.addListener(() => void broadcastActiveTab());
chrome.windows.onFocusChanged.addListener((windowId) => {
	if (windowId === chrome.windows.WINDOW_ID_NONE) return;
	void broadcastActiveTab();
});

// ------------------------
// Utils
// ------------------------
function sleep(ms: number) {
	return new Promise((r) => setTimeout(r, ms));
}

function isLeetCodeProblemUrl(url: string) {
	try {
		const u = new URL(url);
		if (!(u.hostname === "leetcode.com" || u.hostname.endsWith(".leetcode.com"))) return false;
		return /^\/problems\/[^/]+(\/|$)/.test(u.pathname);
	} catch {
		return false;
	}
}

function pickProblemUrlToOpen(clickedTab: chrome.tabs.Tab): string {
	const clickedUrl = clickedTab?.url ?? "";
	if (clickedUrl && isLeetCodeProblemUrl(clickedUrl)) return clickedUrl;
	return LEETCODE_URL;
}

// ------------------------
// Side panel behavior (prevent Chrome auto-opening on the old tab)
// ------------------------
function initSidePanelBehavior() {
	try {
		chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }, () => void chrome.runtime.lastError);
	} catch {
		// ignore
	}
}
initSidePanelBehavior();
chrome.runtime.onInstalled.addListener(() => initSidePanelBehavior());
chrome.runtime.onStartup.addListener(() => initSidePanelBehavior());

// ------------------------
// Open side panel for a tab (MUST be called inside user gesture stack)
// ------------------------
function openPanelForTab_Gesture(tabId: number) {
	try {
		chrome.sidePanel.setOptions({ tabId, enabled: true, path: SIDE_PANEL_PATH }, () => {
			const err1 = chrome.runtime.lastError;
			if (err1) {
				console.warn("[LC Mock Interview] sidePanel.setOptions failed:", err1.message);
				return;
			}
			chrome.sidePanel.open({ tabId }, () => {
				const err2 = chrome.runtime.lastError;
				if (err2) console.warn("[LC Mock Interview] sidePanel.open failed:", err2.message);
			});
		});
	} catch (e) {
		console.warn("[LC Mock Interview] openPanelForTab_Gesture exception:", e);
	}
}

// ------------------------
// Content script injection helpers
// ------------------------
async function ensureContentScript(tabId: number): Promise<boolean> {
	try {
		const pong = await chrome.tabs.sendMessage(tabId, { type: "LC_PING" });
		if (pong?.ok) return true;
	} catch {}

	try {
		await chrome.scripting.executeScript({
			target: { tabId },
			files: [CONTENT_SCRIPT_FILE],
		});
	} catch (e) {
		console.warn("[LC Mock Interview] executeScript failed:", e);
		return false;
	}

	await sleep(150);
	try {
		const pong2 = await chrome.tabs.sendMessage(tabId, { type: "LC_PING" });
		return !!pong2?.ok;
	} catch {
		return false;
	}
}

async function requestCurrentProblemFromTab(tabId: number) {
	const ok = await ensureContentScript(tabId);

	if (!ok) {
		await sleep(400);
		const ok2 = await ensureContentScript(tabId);
		if (!ok2) {
			broadcastToPanel({ type: "LC_NOT_ON_PROBLEM" });
			return;
		}
	}

	try {
		const resp = await chrome.tabs.sendMessage(tabId, { type: "LC_GET_CURRENT_PROBLEM" });
		if (resp?.ok) {
			if (resp.problem) broadcastToPanel({ type: "LC_PROBLEM_CHANGED", problem: resp.problem });
			else broadcastToPanel({ type: "LC_NOT_ON_PROBLEM" });
		} else {
			broadcastToPanel({ type: "LC_NOT_ON_PROBLEM" });
		}
	} catch {
		broadcastToPanel({ type: "LC_NOT_ON_PROBLEM" });
	}
}

// ------------------------
// Session tab helper
// ------------------------
async function getSessionTab(): Promise<chrome.tabs.Tab | null> {
	if (sessionTabId === null && sessionWindowId === null) await loadSessionFromStorage();
	if (!sessionTabId) return null;

	try {
		const t = await chrome.tabs.get(sessionTabId);
		return t?.id ? t : null;
	} catch {
		await setSession(null, null);
		return null;
	}
}

// ------------------------
// Session tab URL watcher (NO invalid-page window; just broadcast state)
// ------------------------
let sessionUrlDebounceTimer: number | null = null;

function scheduleSessionUrlSync(tabId: number) {
	if (sessionUrlDebounceTimer !== null) {
		try {
			clearTimeout(sessionUrlDebounceTimer);
		} catch {}
	}
	sessionUrlDebounceTimer = setTimeout(() => {
		sessionUrlDebounceTimer = null;
		void (async () => {
			try {
				const t = await chrome.tabs.get(tabId);
				const url = t?.url ?? "";
				if (!url || !isLeetCodeProblemUrl(url)) {
					broadcastToPanel({ type: "LC_NOT_ON_PROBLEM" });
					return;
				}
				await requestCurrentProblemFromTab(tabId);
			} catch {
				// If the tab disappeared or can't be accessed, do nothing here.
			}
		})();
	}, 250) as unknown as number;
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
	if (!sessionTabId || tabId !== sessionTabId) return;

	// URL changes (navigations/spa updates) OR page completes
	if (typeof changeInfo.url === "string" || changeInfo.status === "complete") {
		// if we can see the new URL right away, use it; otherwise defer to tabs.get
		const url = (typeof changeInfo.url === "string" ? changeInfo.url : tab?.url) ?? "";
		if (url && !isLeetCodeProblemUrl(url)) {
			broadcastToPanel({ type: "LC_NOT_ON_PROBLEM" });
			return;
		}
		scheduleSessionUrlSync(tabId);
	}
});

// ------------------------
// GitHub Models helpers (unchanged)
// ------------------------
async function getGithubPat(): Promise<string | null> {
	const { githubPat = "" } = await chrome.storage.local.get({ githubPat: "" });
	const tok = (githubPat as string).trim();
	return tok ? tok : null;
}

function asStringArray(v: any): string[] {
	if (!Array.isArray(v)) return [];
	return v.filter((x) => typeof x === "string");
}

function clampScore(v: any, fallback: 1 | 2 | 3 | 4): 1 | 2 | 3 | 4 {
	if (v === 1 || v === 2 || v === 3 || v === 4) return v;
	return fallback;
}

function normalizeOverallSignal(v: any): EvalResponse["overall_signal"] {
	if (v === "Strong No Hire" || v === "No Hire" || v === "Hire" || v === "Strong Hire") return v;
	return "No Hire";
}

function normalizeEvalResponse(raw: any): EvalResponse {
	const scores = raw?.scores ?? {};
	const evidence = raw?.evidence ?? {};
	const weaknesses = asStringArray(raw?.weaknesses?.length ? raw.weaknesses : raw?.weaknesses);

	return {
		scores: {
			problem_solving: clampScore(scores.problem_solving, 2),
			coding: clampScore(scores.coding, 2),
			communication: clampScore(scores.communication, 2),
			cs_fundamentals: clampScore(scores.cs_fundamentals, 2),
		},
		overall_signal: normalizeOverallSignal(raw?.overall_signal),
		strengths: asStringArray(raw?.strengths),
		weaknesses,
		evidence: {
			problem_solving: asStringArray(evidence?.problem_solving),
			coding: asStringArray(evidence?.coding),
			communication: asStringArray(evidence?.communication),
			cs_fundamentals: asStringArray(evidence?.cs_fundamentals),
		},
		checklist_inferred: raw?.checklist_inferred ?? undefined,
		recommendations: asStringArray(raw?.recommendations),
	};
}

function makeRubricPrompt(): string {
	return `
You are an interviewer grading a candidate using a Google-style rubric.
Return ONLY valid JSON. Output JSON only.
`.trim();
}

async function evaluateWithGitHubModels(req: EvalRequest, githubPat: string): Promise<any> {
	const model = req.model ?? DEFAULT_MODEL;
	const rubric = makeRubricPrompt();

	const userContent = `
Problem: ${req.problemTitle}
URL: ${req.problemUrl ?? "N/A"}
Language: ${req.language ?? "unknown"}

=== PROBLEM DESCRIPTION ===
${req.problemDescription ?? "(not provided)"}

=== SUBMISSION OUTCOME ===
submitVerdict: ${req.submitVerdict ?? "unknown"}
submitPassedAllTests: ${typeof req.submitPassedAllTests === "boolean" ? String(req.submitPassedAllTests) : "unknown"}

=== TRANSCRIPT ===
${req.transcript}

=== RUNS ===
${JSON.stringify(req.runs ?? {}, null, 2)}

=== SUBMITS ===
${JSON.stringify(req.submits ?? {}, null, 2)}

=== REFERENCE SOLUTIONS ===
${JSON.stringify(req.referenceSolutions ?? [], null, 2)}

=== LATEST CODE ===
${req.code}
`.trim();

	const body = {
		model,
		messages: [
			{ role: "system", content: rubric },
			{ role: "user", content: userContent },
		],
		temperature: 0.2,
		max_tokens: 1600,
	};

	const resp = await fetch(GITHUB_MODELS_ENDPOINT, {
		method: "POST",
		headers: {
			Accept: "application/vnd.github+json",
			Authorization: `Bearer ${githubPat}`,
			"X-GitHub-Api-Version": "2022-11-28",
			"Content-Type": "application/json",
		},
		body: JSON.stringify(body),
	});

	if (!resp.ok) {
		const text = await resp.text();
		throw new Error(`GitHub Models error ${resp.status}: ${text}`);
	}

	const data: any = await resp.json();
	const content = data?.choices?.[0]?.message?.content;
	if (typeof content !== "string") throw new Error("No content returned from model.");
	return JSON.parse(content);
}

// ------------------------
// OPEN PANEL NOW (clicked tab), THEN MOVE TAB TO NEW WINDOW
// ------------------------
chrome.action.onClicked.addListener((clickedTab) => {
	const clickedTabId = clickedTab?.id;

	if (!clickedTabId) {
		console.warn("[LC Mock Interview] No clicked tab id.");
		return;
	}

	// Decide where the interview tab should go
	const targetUrl = pickProblemUrlToOpen(clickedTab);

	//  MUST call sidePanel.open() right here (gesture stack)
	openPanelForTab_Gesture(clickedTabId);

	// Navigate the tab (ok if async; panel already opened)
	try {
		chrome.tabs.update(clickedTabId, { url: targetUrl }, () => void chrome.runtime.lastError);
	} catch {}

	//  Move this SAME tab into a new window (panel follows the tab)
	chrome.windows.create({ tabId: clickedTabId, focused: true, type: "normal" }, (newWindow) => {
		const newWindowId = newWindow?.id ?? null;

		// tabId stays the same when moved
		void setSession(clickedTabId, newWindowId);

		// Best-effort: refresh current problem after move
		void (async () => {
			await sleep(400);
			await requestCurrentProblemFromTab(clickedTabId);
		})();
	});
});

// Clear stale flags
chrome.runtime.onStartup.addListener(() => {
	chrome.storage.session.set({ panelOpen: false, sessionTabId: null, sessionWindowId: null });
	sessionTabId = null;
	sessionWindowId = null;
});
chrome.runtime.onInstalled.addListener(() => {
	chrome.storage.session.set({ panelOpen: false, sessionTabId: null, sessionWindowId: null });
	sessionTabId = null;
	sessionWindowId = null;
});

//  Guarantee: when the session tab closes, close the interview window (panel disappears)
chrome.tabs.onRemoved.addListener((tabId) => {
	if (sessionTabId !== tabId) return;

	const wid = sessionWindowId;

	void (async () => {
		await setSession(null, null);
		broadcastToPanel({ type: "LC_NOT_ON_PROBLEM" });

		if (typeof wid === "number") {
			try {
				await chrome.windows.remove(wid);
			} catch {}
		}
	})();
});

// ------------------------
// Messages
// ------------------------
chrome.runtime.onMessage.addListener((msg: IncomingMessage, _sender, sendResponse) => {
	if (!msg?.type) return;

	if (msg.type === "LC_WHOAMI") {
		sendResponse?.({ ok: true, tabId: _sender.tab?.id ?? null, sessionTabId });
		return;
	}

	if (msg.type === "LC_GET_SESSION_TAB") {
		sendResponse?.({ ok: true, tabId: sessionTabId });
		return;
	}

	if (msg.type === "GET_ACTIVE_TAB") {
		(async () => {
			const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
			const t = tabs?.[0] ?? null;
			sendResponse?.({ ok: true, tabId: t?.id ?? null, url: t?.url ?? null });
		})();
		return true;
	}

	if (msg.type === "FOCUS_SESSION_TAB") {
		(async () => {
			const t = await getSessionTab();
			if (!t?.id) {
				sendResponse?.({ ok: false, error: "No active interview tab." });
				return;
			}
			try {
				await chrome.tabs.update(t.id, { active: true });
				if (typeof t.windowId === "number") await chrome.windows.update(t.windowId, { focused: true });
				sendResponse?.({ ok: true });
			} catch (e: any) {
				sendResponse?.({ ok: false, error: e?.message ?? String(e) });
			}
		})();
		return true;
	}

	if (msg.type === "PANEL_READY") {
		sendResponse?.({ ok: true, sessionTabId });
		void broadcastActiveTab();
		broadcastToPanel({ type: "SESSION_TAB_CHANGED", tabId: sessionTabId });
		return;
	}

	if (msg.type === "PANEL_CLOSED") {
		chrome.storage.session.set({ panelOpen: false });
		sendResponse?.({ ok: true });
		return;
	}

	// forward only if from session tab
	if (msg.type === "LC_PROBLEM_CHANGED") {
		if (isFromSessionTab(_sender)) broadcastToPanel(msg);
		sendResponse?.({ ok: true });
		return;
	}
	if (msg.type === "LC_NOT_ON_PROBLEM") {
		if (isFromSessionTab(_sender)) broadcastToPanel(msg);
		sendResponse?.({ ok: true });
		return;
	}
	if (msg.type === "LC_RUN_CODE" || msg.type === "LC_SUBMIT_CODE" || msg.type === "LC_SUBMIT_RESULT") {
		if (isFromSessionTab(_sender)) broadcastToPanel(msg);
		sendResponse?.({ ok: true });
		return;
	}

	// editor code from session tab only
	if (msg.type === "LC_GET_EDITOR_CODE") {
		(async () => {
			try {
				const t = await getSessionTab();
				if (!t?.id) {
					sendResponse?.({ ok: false, error: "No active interview tab found.", code: null, codeLen: 0 });
					return;
				}

				const ok = await ensureContentScript(t.id);
				if (!ok) {
					sendResponse?.({ ok: false, error: "Content script not available in interview tab.", code: null, codeLen: 0 });
					return;
				}

				const resp = await chrome.tabs.sendMessage(t.id, { type: "LC_GET_EDITOR_CODE" });
				if (resp?.ok && typeof resp.code === "string") sendResponse?.(resp);
				else sendResponse?.({ ok: false, error: resp?.error || "Failed to read editor code.", code: null, codeLen: 0 });
			} catch (e: any) {
				sendResponse?.({ ok: false, error: e?.message ?? String(e), code: null, codeLen: 0 });
			}
		})();
		return true;
	}

	if (msg.type === "FETCH_TOP_SOLUTIONS") {
		(async () => {
			try {
				const language = msg.payload?.language ?? "unknown";
				const limit = Math.max(1, Math.min(10, msg.payload?.limit ?? 3));

				broadcastToPanel({ type: "TOP_SOLUTIONS_STATUS", status: "running" });

				const t = await getSessionTab();
				if (!t?.id) throw new Error("No active interview tab found.");

				const ok = await ensureContentScript(t.id);
				if (!ok) throw new Error("Content script not available in interview tab.");

				const resp = await chrome.tabs.sendMessage(t.id, {
					type: "LC_SCRAPE_TOP_SOLUTIONS",
					payload: { language, limit },
				});

				if (!resp?.ok) throw new Error(resp?.error || "Content script could not scrape solutions.");

				broadcastToPanel({ type: "TOP_SOLUTIONS_RESULT", payload: resp.solutions ?? [] });
				sendResponse?.({ ok: true, count: (resp.solutions ?? []).length });
			} catch (e: any) {
				const err = e?.message ?? String(e);
				broadcastToPanel({ type: "TOP_SOLUTIONS_ERROR", error: err });
				sendResponse?.({ ok: false, error: err });
			}
		})();
		return true;
	}

	if (msg.type === "EVALUATE") {
		(async () => {
			try {
				broadcastToPanel({ type: "EVAL_STATUS", status: "running" });

				const pat = await getGithubPat();
				if (!pat) {
					broadcastToPanel({
						type: "EVAL_ERROR",
						error: "Missing GitHub token. Save it in options (chrome.storage.local key: 'githubPat').",
					});
					sendResponse?.({ ok: false, error: "Missing GitHub token" });
					return;
				}

				const raw = await evaluateWithGitHubModels(msg.payload, pat);
				const normalized = normalizeEvalResponse(raw);

				broadcastToPanel({ type: "EVAL_RESULT", payload: normalized });
				sendResponse?.({ ok: true });
			} catch (e: any) {
				const err = e?.message ?? String(e);
				broadcastToPanel({ type: "EVAL_ERROR", error: err });
				sendResponse?.({ ok: false, error: err });
			}
		})();
		return true;
	}

	sendResponse?.({ ok: false, error: "Unhandled message type" });
});
