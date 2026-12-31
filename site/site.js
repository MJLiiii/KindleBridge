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

// Glass that bends what is behind its edges, like a thick lens. Only Chromium can use an SVG filter on a backdrop;
// other browsers keep the plain blur from the style sheet.
const SVG = "http://www.w3.org/2000/svg";
const plain = matchMedia("(prefers-reduced-transparency: reduce), (prefers-contrast: more)");

/** A picture that says, for each pixel, where to look instead: red is sideways, green is up and down. */
function lensMap(w, h, radius, rim) {
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	const context = canvas.getContext("2d"), image = context.createImageData(w, h);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const px = x + .5 - w / 2, py = y + .5 - h / 2;
			const qx = Math.abs(px) - w / 2 + radius, qy = Math.abs(py) - h / 2 + radius;
			const corner = qx > 0 && qy > 0, length = corner ? Math.hypot(qx, qy) : Math.max(qx, qy);
			const nx = corner ? qx / length : Number(qx > qy), ny = corner ? qy / length : Number(qx <= qy);
			const bend = Math.min(1, Math.max(0, 1 + (length - radius) / rim)) ** 2.2;
			const at = (y * w + x) * 4;
			image.data[at] = 128 - 127 * bend * nx * Math.sign(px);
			image.data[at + 1] = 128 - 127 * bend * ny * Math.sign(py);
			image.data[at + 2] = 128;
			image.data[at + 3] = 255;
		}
	}
	context.putImageData(image, 0, 0);
	return canvas.toDataURL();
}

function make(name, attributes, parent) {
	const element = document.createElementNS(SVG, name);
	for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
	parent.append(element);
	return element;
}

if ("chrome" in window && CSS.supports("backdrop-filter", "url(#x)") && !plain.matches) {
	const box = make("svg", { width: 0, height: 0, "aria-hidden": "true", class: "lenses" }, document.body);
	const lenses = new Map();
	const fit = new ResizeObserver(entries => {
		for (const { target } of entries) {
			const w = target.offsetWidth, h = target.offsetHeight, lens = lenses.get(target);
			if (!w || !h || lens.size == `${w} ${h}`) continue;
			lens.size = `${w} ${h}`;
			const radius = Math.min(parseFloat(getComputedStyle(target).borderTopLeftRadius), w / 2, h / 2);
			const rim = Math.min(26, h / 2.4);
			lens.filter.replaceChildren();
			make("feImage", { href: lensMap(w, h, radius, rim), x: 0, y: 0, width: w, height: h, result: "map" }, lens.filter);
			make("feGaussianBlur", { in: "SourceGraphic", stdDeviation: target.classList.contains("clear") ? 1.5 : 5, result: "soft" }, lens.filter);
			make("feDisplacementMap", { in: "soft", in2: "map", scale: rim * 3, xChannelSelector: "R", yChannelSelector: "G" }, lens.filter);
			target.style.backdropFilter = `url(#${lens.filter.id}) saturate(1.6)`;
		}
	});
	document.querySelectorAll(".glass").forEach((target, i) => {
		const filter = make("filter", { id: `lens${i}`, x: 0, y: 0, width: "100%", height: "100%", "color-interpolation-filters": "sRGB" }, box);
		lenses.set(target, { filter });
		fit.observe(target);
	});
}
