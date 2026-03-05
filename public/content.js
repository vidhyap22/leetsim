// content.js
(() => {
	// Prevent double-init if content script is injected twice
	if (window.__LC_MOCK_INTERVIEW_CONTENT_LOADED__) {
		console.log("[LC Mock Interview] content.js already loaded, skipping");
		return;
	}
	window.__LC_MOCK_INTERVIEW_CONTENT_LOADED__ = true;

	console.log("[LC Mock Interview] content.js LOADED on", location.href);

	// ----------------------------
	// Problem parsing helpers
	// ----------------------------
	function parseProblemFromUrl(urlStr) {
		try {
			const u = new URL(urlStr);
			const m = u.pathname.match(/^\/problems\/([^/]+)(\/|$)/);
			if (!m) return null;
			return { slug: m[1] };
		} catch {
			return null;
		}
	}

	function getProblemDescriptionText() {
		const el = document.querySelector("div[data-track-load='description_content']");
		if (!el) return null;

		// innerText preserves line breaks & formatting better than textContent
		const text = (el.innerText || "").trim();
		return text.length ? text : null;
	}

	function getProblemNameFromTitle() {
		const t = document.title || "";
		return t.replace(/\s*-\s*LeetCode\s*$/i, "").trim();
	}

	function getProblemNumberFromDom() {
		const candidates = Array.from(document.querySelectorAll("h1, h2, [data-cy], [class*='title']"));
		for (const el of candidates) {
			const text = (el.textContent || "").trim();
			const m = text.match(/^(\d+)\.\s+(.+)/);
			if (m) return { id: m[1], name: m[2].trim() };
		}
		return null;
	}

	function currentProblemInfo() {
		const parsed = parseProblemFromUrl(location.href);
		if (!parsed) return null;

		const dom = getProblemNumberFromDom();
		const name = dom?.name || getProblemNameFromTitle() || parsed.slug.replace(/-/g, " ");
		const id = dom?.id || null;
		const description = getProblemDescriptionText();

		return { id, name, slug: parsed.slug, url: location.href, description };
	}

	function sendProblemInfo() {
		const p = currentProblemInfo();
		if (!p) {
			chrome.runtime.sendMessage({ type: "LC_NOT_ON_PROBLEM" }, () => void chrome.runtime.lastError);
			return;
		}
		chrome.runtime.sendMessage({ type: "LC_PROBLEM_CHANGED", problem: p }, () => void chrome.runtime.lastError);
	}

	// ----------------------------
	//  SPA navigation detection (reliable)
	// ----------------------------
	let lastHref = location.href;

	function onRouteMaybeChanged() {
		if (location.href === lastHref) return;
		lastHref = location.href;
		sendProblemInfo();
	}

	(function patchHistory() {
		try {
			const _pushState = history.pushState;
			const _replaceState = history.replaceState;

			history.pushState = function (...args) {
				const ret = _pushState.apply(this, args);
				queueMicrotask(onRouteMaybeChanged);
				return ret;
			};

			history.replaceState = function (...args) {
				const ret = _replaceState.apply(this, args);
				queueMicrotask(onRouteMaybeChanged);
				return ret;
			};

			window.addEventListener("popstate", () => queueMicrotask(onRouteMaybeChanged));
		} catch (e) {
			console.warn("[LC Mock Interview] history patch failed:", e);
		}
	})();

	const routeObs = new MutationObserver(() => onRouteMaybeChanged());
	routeObs.observe(document.documentElement, { childList: true, subtree: true });

	// Initial send + delayed resend (LeetCode often populates title/DOM slightly later)
	sendProblemInfo();
	setTimeout(sendProblemInfo, 800);
	setTimeout(sendProblemInfo, 2000);

	// ----------------------------
	// Page-world bridge: read Monaco reliably (content scripts are isolated)
	// ----------------------------
	const PAGE_BRIDGE_ID = "__LC_MI_PAGE_BRIDGE__";

	function ensurePageBridgeInjected() {
		if (document.getElementById(PAGE_BRIDGE_ID)) return;

		const s = document.createElement("script");
		s.id = PAGE_BRIDGE_ID;
		s.textContent = `
      (function(){
        if (window.__LC_MI_BRIDGE_INSTALLED__) return;
        window.__LC_MI_BRIDGE_INSTALLED__ = true;

        function readMonacoBest(){
          try{
            const models = window.monaco?.editor?.getModels?.() || [];
            if (!models.length) return null;

            let best = "";
            for (const m of models){
              const v = (m?.getValue?.() || "");
              if (v.trim().length > best.trim().length) best = v;
            }
            return best && best.trim().length ? best : null;
          } catch(e){
            return null;
          }
        }

        window.addEventListener("message", (ev) => {
          const msg = ev.data;
          if (!msg || msg.source !== "LC_MI" || msg.type !== "REQ_CODE") return;

          const code = readMonacoBest();
          window.postMessage({ source:"LC_MI", type:"RES_CODE", reqId: msg.reqId, code }, "*");
        });
      })();
    `;
		(document.head || document.documentElement).appendChild(s);
		s.remove();
	}

	function getCodeFromPageWorld(timeoutMs = 2500) {
		ensurePageBridgeInjected();

		return new Promise((resolve) => {
			const reqId = `${Date.now()}:${Math.random().toString(16).slice(2)}`;
			let done = false;

			const onMsg = (ev) => {
				const msg = ev.data;
				if (!msg || msg.source !== "LC_MI" || msg.type !== "RES_CODE" || msg.reqId !== reqId) return;
				done = true;
				window.removeEventListener("message", onMsg);
				resolve(typeof msg.code === "string" ? msg.code : null);
			};

			window.addEventListener("message", onMsg);
			window.postMessage({ source: "LC_MI", type: "REQ_CODE", reqId }, "*");

			setTimeout(() => {
				if (done) return;
				window.removeEventListener("message", onMsg);
				resolve(null);
			}, timeoutMs);
		});
	}

	// ----------------------------
	// Editor read helper (Monaco page-world -> textarea -> DOM fallback)
	// ----------------------------
	async function readEditorTextBestEffortAsync() {
		const pageCode = await getCodeFromPageWorld(2500);
		if (pageCode && pageCode.trim().length > 0) return pageCode;

		const monacoTA = document.querySelector("textarea.inputarea");
		if (monacoTA && typeof monacoTA.value === "string" && monacoTA.value.trim().length > 0) {
			return monacoTA.value;
		}

		const cm = document.querySelector(".CodeMirror");
		if (cm) {
			const lines = cm.querySelectorAll(".CodeMirror-line");
			const text = Array.from(lines)
				.map((l) => l.textContent || "")
				.join("\n");
			if (text.trim().length > 20) return text;
		}

		const monacoLines = document.querySelectorAll(".view-lines .view-line");
		if (monacoLines.length) {
			const text = Array.from(monacoLines)
				.map((l) => l.textContent || "")
				.join("\n");
			if (text.trim().length > 20) return text;
		}

		return null;
	}

	function sleep(ms) {
		return new Promise((r) => setTimeout(r, ms));
	}

	async function captureEditorTextStable({ timeoutMs = 9000, minChars = 10, stableRounds = 2, intervalMs = 200 } = {}) {
		const start = Date.now();
		let last = null;
		let stable = 0;
		let best = null;

		while (Date.now() - start < timeoutMs) {
			const cur = await readEditorTextBestEffortAsync();
			const trimmed = (cur || "").trim();

			if (!best || trimmed.length > best.length) best = trimmed;

			if (trimmed.length >= minChars) {
				if (last === trimmed) stable += 1;
				else stable = 0;

				last = trimmed;

				if (stable >= stableRounds) return trimmed;
			} else {
				last = trimmed || null;
				stable = 0;
			}

			await sleep(intervalMs);
		}

		return best && best.length ? best : null;
	}

	// ----------------------------
	// Dedupe (shared by click + keyboard)
	// ----------------------------
	let lastActionKey = "";
	let lastActionAt = 0;

	function shouldDedupe(action) {
		const now = Date.now();
		const key = `${action}|${location.href}`;
		if (key === lastActionKey && now - lastActionAt < 700) return true;
		lastActionKey = key;
		lastActionAt = now;
		return false;
	}

	function makeEventId(action) {
		return `${action}:${location.href}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
	}

	// ----------------------------
	//  Submit verdict capture (Accepted / WA / TLE / ...)
	// ----------------------------
	const VERDICTS = ["Accepted", "Wrong Answer", "Time Limit Exceeded", "Memory Limit Exceeded", "Runtime Error", "Compile Error", "Output Limit Exceeded"];

	let lastSubmitAt = 0;
	let lastVerdictSentKey = "";
	let lastVerdictSentAt = 0;

	function findVerdictInText(text) {
		const t = (text || "").toLowerCase();
		for (const v of VERDICTS) {
			if (t.includes(v.toLowerCase())) return v;
		}
		return null;
	}

	function emitVerdict(verdict, rawText) {
		const now = Date.now();
		const key = `${verdict}|${location.href}`;

		if (key === lastVerdictSentKey && now - lastVerdictSentAt < 1200) return;
		lastVerdictSentKey = key;
		lastVerdictSentAt = now;

		chrome.runtime.sendMessage(
			{
				type: "LC_SUBMIT_RESULT",
				payload: {
					url: location.href,
					verdict,
					passedAllTests: verdict === "Accepted",
					ts: now,
					rawText: (rawText || "").slice(0, 2000),
				},
			},
			() => void chrome.runtime.lastError,
		);
	}

	// ----------------------------
	//  Run/Submit action capture (waits for stable code)
	// ----------------------------
	async function sendAction(action, via) {
		if (!action) return;
		if (shouldDedupe(action)) return;

		if (action === "submit") lastSubmitAt = Date.now();

		const eventId = makeEventId(action);

		const code = await captureEditorTextStable({
			timeoutMs: action === "submit" ? 12000 : 9000,
			minChars: 10,
			stableRounds: 2,
			intervalMs: 200,
		});

		const trimmed = (code || "").trim();
		const payload = {
			url: location.href,
			code: trimmed.length ? trimmed : null,
			ts: Date.now(),
			eventId,
			via,
			codeLen: trimmed.length,
			codeHead: trimmed.slice(0, 200),
		};

		console.log("[LC Mock Interview] captured code", { action, via, codeLen: payload.codeLen });

		if (action === "run") {
			chrome.runtime.sendMessage({ type: "LC_RUN_CODE", payload }, () => void chrome.runtime.lastError);
		} else {
			chrome.runtime.sendMessage({ type: "LC_SUBMIT_CODE", payload }, () => void chrome.runtime.lastError);
		}
	}

	function buttonInfo(el) {
		const aria = (el.getAttribute?.("aria-label") || "").toLowerCase();
		const data = (el.getAttribute?.("data-e2e-locator") || "").toLowerCase();
		const testid = (el.getAttribute?.("data-testid") || "").toLowerCase();
		const text = (el.textContent || "").trim().toLowerCase();
		return { aria, data, testid, text };
	}

	function inferActionFromButton(btn) {
		const { aria, data, testid, text } = buttonInfo(btn);
		const hay = `${text} ${aria} ${data} ${testid}`;
		if (hay.includes("submit")) return "submit";
		if (hay.includes("run")) return "run";
		return null;
	}

	document.addEventListener(
		"click",
		(e) => {
			const target = e.target instanceof Element ? e.target : null;
			if (!target) return;
			const btn = target.closest("button, [role='button']");
			if (!btn) return;
			const action = inferActionFromButton(btn);
			if (!action) return;
			sendAction(action, "click");
		},
		true,
	);

	document.addEventListener(
		"keydown",
		(e) => {
			const isCmdOrCtrl = e.metaKey || e.ctrlKey;
			if (!isCmdOrCtrl) return;

			if (e.key === "'" || e.code === "Quote") {
				sendAction("run", "keyboard");
				return;
			}

			if (e.key === "Enter" || e.code === "Enter" || e.code === "NumpadEnter") {
				sendAction("submit", "keyboard");
				return;
			}
		},
		true,
	);

	// Observe DOM changes and look for verdict text ONLY shortly after submit
	const verdictObs = new MutationObserver(() => {
		if (!lastSubmitAt || Date.now() - lastSubmitAt > 20000) return;
		const bodyText = document.body?.innerText || "";
		const verdict = findVerdictInText(bodyText);
		if (!verdict) return;
		emitVerdict(verdict, bodyText);
	});
	verdictObs.observe(document.documentElement, { childList: true, subtree: true });

	// ----------------------------
	//  Message API (matches service worker)
	// ----------------------------
	chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
		if (!msg?.type) return;

		if (msg.type === "LC_PING") {
			sendResponse({ ok: true });
			return;
		}

		if (msg.type === "LC_GET_CURRENT_PROBLEM") {
			sendResponse({ ok: true, problem: currentProblemInfo() });
			return;
		}

		if (msg.type === "LC_FORCE_PROBLEM_RESEND") {
			sendProblemInfo();
			sendResponse({ ok: true });
			return;
		}

		if (msg.type === "LC_GET_EDITOR_CODE") {
			(async () => {
				const code = await captureEditorTextStable({ timeoutMs: 10000, minChars: 10, stableRounds: 2, intervalMs: 200 });
				const trimmed = (code || "").trim();
				sendResponse({
					ok: true,
					code: trimmed.length ? trimmed : null,
					codeLen: trimmed.length,
					codeHead: trimmed.slice(0, 200),
				});
			})();
			return true;
		}
	});

	console.log("[LC Mock Interview] listeners attached: route + run/submit + verdict + ping + current-problem + editor-code-bridge");
})();
