const input = document.getElementById("token");
const status = document.getElementById("status");

chrome.storage.local.get({ githubPat: "" }, ({ githubPat }) => {
	if (githubPat) {
		input.value = githubPat;
		status.textContent = "Token already saved.";
	}
});

document.getElementById("save").addEventListener("click", async () => {
	const githubPat = input.value.trim();

	if (!githubPat.startsWith("ghp_") && !githubPat.startsWith("github_pat")) {
		status.textContent = "That doesn’t look like a GitHub token.";
		return;
	}

	await chrome.storage.local.set({ githubPat });
	status.textContent = "Token saved successfully.";
});
