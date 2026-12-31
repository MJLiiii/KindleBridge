// The demo at the top: highlight a sentence on the page, and it appears in the note.
const sentences = [...document.querySelectorAll("[data-c]")];
const note = document.getElementById("note");

function show() {
	const chosen = sentences.filter(s => "on" in s.dataset);
	note.replaceChildren(...chosen.map(s => {
		const line = document.createElement("li"), page = document.createElement("span");
		page.textContent = "(Sample, 2026, p. 1)";
		line.append(`“${s.textContent}” `, page);
		return line;
	}));
	if (!chosen.length) {
		const line = document.createElement("li");
		line.className = "none";
		line.textContent = "Nothing highlighted yet.";
		note.append(line);
	}
}

function toggle(s) {
	s.toggleAttribute("data-on");
	s.setAttribute("aria-pressed", "on" in s.dataset);
	show();
}

for (const s of sentences) {
	s.tabIndex = 0;
	s.setAttribute("role", "button");
	s.setAttribute("aria-pressed", "on" in s.dataset);
	s.addEventListener("click", () => toggle(s));
	s.addEventListener("keydown", e => {
		if (e.key != "Enter" && e.key != " ") return;
		e.preventDefault();
		toggle(s);
	});
}
document.getElementById("try").hidden = false;
