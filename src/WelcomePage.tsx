// WelcomePage.tsx
import React from "react";
import "./styles/WelcomePage.css";

type Problem = { id: string | null; name: string; slug: string; url: string };
type InputMode = "voice" | "type";

type Props = {
	problem: Problem | null;
	title: string;
	inputMode: InputMode;
	onChangeInputMode: (mode: InputMode) => void;
	onStart: () => void;
};

export function WelcomePage({ problem, title, inputMode, onChangeInputMode, onStart }: Props) {
	return (
		<div className="welcomeRoot">
			<div style={{ display: "flex", justifyContent: "center" }}>
				<img src="./assets/titled_logo.png" alt="Logo" style={{ width: "90%" }} />
			</div>

			{/* <h1 className="welcomeH1">Welcome</h1> */}
			<p className="welcomeSub">Navigate to a LeetCode problem to start your interview.</p>

			<div className="welcomeCard">
				<div className="welcomeCardLabel">Detected problem</div>
				<div className="welcomeCardTitle">{problem ? title : "—"}</div>
				{problem?.slug ? (
					<div className="welcomeSlug">
						<code>{problem.slug}</code>
					</div>
				) : null}
			</div>

			<div className="welcomeCard">
				<div className="welcomeCardLabel">Interview input</div>

				<div className="welcomeSegment">
					<button className={`welcomeSegmentBtn ${inputMode === "voice" ? "active" : ""}`} onClick={() => onChangeInputMode("voice")}>
						Voice
					</button>

					<button className={`welcomeSegmentBtn ${inputMode === "type" ? "active" : ""}`} onClick={() => onChangeInputMode("type")}>
						Typed
					</button>
				</div>
			</div>

			<button className="welcomeStartBtn" disabled={!problem} onClick={onStart}>
				Start interview
			</button>

			{/* {!problem ? (
				<p className="welcomeTip">
					Tip: open any URL like <code>/problems/...</code>.
				</p>
			) : null} */}
		</div>
	);
}
