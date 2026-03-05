# LeetSIM (LeetCode Mock Interview) — Chrome Extension

LeetSIM turns any LeetCode problem into a timed mock interview with a checklist, transcript/notes, and an AI-generated interview summary.

<p align="center">
  <img src="public/assets/home.png" width="30%" />
  <img src="public/assets/interview.png" width="30%" />
  <img src="public/assets/summary.png" width="30%" />
</p>

---

## Setup: GitHub Models Token (Required for Evaluation)

This extension uses **GitHub Models** to generate the interview evaluation (scores, strengths/weaknesses, recommendations, etc.).  
You must provide a GitHub token in the extension **Options** page.

### 1) Create a GitHub token

- Create a **GitHub Personal Access Token** (PAT) with appropriate permissions for GitHub Models access.
- Copy the token once created.

### 2) Set the token in the extension

1. Open **Chrome** → go to `chrome://extensions`
2. Enable **Developer mode** (top-right)
3. Find **LeetSIM / LeetCode Mock Interview**
4. Click **Details**
5. Click **Extension options**
6. Paste your token into the **GitHub Token** field and save

> Internally the token is stored in `chrome.storage.local` under the key `githubPat`.

---

## How to Start an Interview

1. Open Chrome on any page (ideally a LeetCode problem page).
2. Click the **LeetSIM extension icon** in the toolbar.

When you click the icon:

- The extension opens the side panel **immediately** (required by Chrome’s user-gesture restriction).
- Then it **moves the tab into a brand-new window** (your dedicated interview window).
- If you weren’t already on a LeetCode problem, it will navigate you to LeetCode.

From there:

- Confirm the detected problem
- Choose **Voice** or **Typed**
- Click **Start interview**

---

## During the Interview

- Use the checklist to track interview behaviors (before coding / while coding / after coding)
- Your transcript/notes are captured in the panel

### Runs and Progress Tracking

Multiple **Run Code** executions are allowed.

For each run the extension:

- Captures the **code snapshot**
- Records the **run result**
- Inserts a **RUN #n marker** into the transcript
- Tracks run count in the panel

This allows you to simulate iterative debugging during an interview.

---

### Submissions

When you click **Submit** on LeetCode:

- The extension detects the submission result
- Records the verdict and test results
- Adds a **SUBMIT #n entry** to the transcript

Submitting also **automatically triggers the end of the interview**.

You can also end the interview manually by pressing **End Interview**.

---

## End of Interview & Summary

Click **End interview** to generate an **Interview Summary**, including:

- Overall signal (Hire / No Hire)
- Scores across categories
- Strengths / Weaknesses / Recommendations
- Debug JSON (optional)

If evaluation fails, double-check your GitHub token in **Options**.

---

## Troubleshooting

### “Missing GitHub token”

You haven’t set the token yet:

- Go to **Extension options**
- Set the GitHub token (PAT)
- Retry evaluation

### “Navigate to a LeetCode problem to start your interview”

The current interview tab isn’t on a recognized LeetCode problem URL.

- Navigate to a LeetCode `/problems/<slug>/` page
- The panel will update once the session tab is on a valid problem

---

## Notes

- This extension uses a Manifest V3 **service worker**.
- The side panel must be opened directly from the icon click due to Chrome restrictions.
- Clicking the icon always launches the interview in a dedicated window for focus.
