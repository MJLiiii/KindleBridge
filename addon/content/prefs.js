/* The page in Settings > KindleBridge */
// Zotero runs this file in its own scope; the page looks for the name on the window.
window.KindleBridgePane = {
	$: id => document.getElementById("ks-" + id),

	init() {
		let sync = this.sync = Zotero.KindleBridge, $ = this.$;
		sync.onChange = () => this.refresh();
		window.addEventListener("unload", () => {
			if (sync.onChange) sync.onChange = null;
		});
		$("now").addEventListener("click", () => sync.syncNow());
		$("many").addEventListener("click", () => sync.sync({ asked: true, many: true }));
		$("save").addEventListener("click", () => this.savePassword());
		$("test").addEventListener("click", () => this.test());
		$("choose").addEventListener("click", () => this.chooseFolder());
		$("forget").addEventListener("click", () => {
			sync.pref("folder", "");
			this.showFolders();
		});
		$("takeover-button").addEventListener("click", () => this.takeOver());
		for (let id of ["user", "enabled", "kindle", "tag"]) {
			$(id).addEventListener("change", () => setTimeout(() => {
				this.refresh();
				if (id == "enabled" && $("enabled").checked) sync._soon(1000);
			}, 50));
		}
		for (let a of document.querySelectorAll("#kindlebridge-pane-box a[data-url]")) {
			a.addEventListener("click", (e) => {
				e.preventDefault();
				Zotero.launchURL(a.dataset.url);
			});
		}
		this.refresh();
		this.showScript();
		this.showFolders();
	},

	refresh() {
		let { sync, $ } = this, state = sync.state;
		if (!$("status")) return;
		let user = sync.pref("smtpUser").trim(), known = sync.Mail.services[user.split("@").pop().toLowerCase()];
		for (let e of document.querySelectorAll(".ks-server")) e.hidden = !user.includes("@") || (!!known && !sync.pref("smtpHost"));
		$("password").placeholder = sync.pref("password") ? "Saved" : "";
		let text;
		if (sync.broken) text = `Off, because ${sync.broken}.`;
		else if (!state) text = "Starting…";
		else if (sync.progress) text = sync.progress;
		else if (sync.running) text = "Syncing…";
		else {
			let parts = [], sent = Object.keys(state.sent).length, failed = Object.values(state.failed), noPDF = Object.keys(state.noPDF).length;
			if (!sync.pref("enabled")) parts.push(sync.missing() ? `To start, add ${sync.missing()}, then switch it on.` : "Switched off.");
			else if (sync.missing()) parts.push(`Please add ${sync.missing()}.`);
			parts.push(`${sent} paper${sent == 1 ? "" : "s"} sent so far.`);
			if (state.last) parts.push(`Last sync: ${new Date(state.last.time).toLocaleString()}.`);
			if (state.mail) parts.push(`Problem: ${state.mail.why}.`);
			if (failed.length) parts.push(`${failed.length} could not be sent: ${failed[0].why}.`);
			if (noPDF) parts.push(`${noPDF} tagged paper${noPDF == 1 ? " has" : "s have"} no PDF yet.`);
			text = parts.join(" ");
		}
		$("status").textContent = text;
		let tag = sync.pref("tag").trim() || "kindle";
		$("results").textContent = `After sending, the tag "${tag}" changes to "${tag}-sent", or to "${tag}-failed" if the paper can't be sent. `
			+ `Add "${tag}" again to send a paper again. If a tagged paper has no PDF, Zotero looks for one. If the same paper was sent before, you are asked first.`;
		$("now").disabled = !state || !!sync.running;
		$("many").hidden = !sync.waiting;
		$("many").textContent = `Send ${sync.waiting} Waiting Papers`;
		let log = $("log");
		log.replaceChildren(...(state?.log || []).slice(-40).reverse().map(([when, what]) => {
			let li = document.createElementNS("http://www.w3.org/1999/xhtml", "li");
			let time = document.createElementNS("http://www.w3.org/1999/xhtml", "time");
			time.textContent = new Date(when).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
			li.append(time, what);
			return li;
		}));
		if (!log.childElementCount) log.textContent = "Nothing yet.";
	},

	async savePassword() {
		let ok = await this.sync.savePassword(this.$("password").value);
		if (ok) this.$("password").value = "";
		this.refresh();
		return ok;
	},

	async busy(button, result, job) {
		button.disabled = true;
		result.textContent = "One moment…";
		try {
			result.textContent = await job();
		}
		catch (e) {
			Zotero.logError(e);
			result.textContent = e.message[0].toUpperCase() + e.message.slice(1) + ".";
		}
		button.disabled = false;
		this.refresh();
	},

	test() {
		return this.busy(this.$("test"), this.$("test-result"), async () => {
			if (this.$("password").value) await this.savePassword();
			await this.sync.sendTest();
			return "Sent. It should be on your Kindle in a few minutes. If not, check Amazon's approved list and your inbox.";
		});
	},

	async showScript() {
		let { on, history } = await this.sync.scriptStatus();
		this.$("takeover").hidden = !on && (!history || !!this.sync.state?.tookOver);
		this.$("takeover-text").textContent = on
			? "The sync script is running on this Mac. Switching stops it and copies its settings, its app password and its list of sent papers, so nothing is sent twice."
			: "The sync script was used on this computer. Switching copies its settings and its list of sent papers, so nothing is sent twice.";
	},

	takeOver() {
		return this.busy(this.$("takeover-button"), this.$("takeover-result"), async () => {
			let { papers, missing } = await this.sync.takeOver();
			for (let [id, name] of [["user", "smtpUser"], ["kindle", "kindleEmail"], ["tag", "tag"]]) this.$(id).value = this.sync.pref(name);
			for (let [id, name] of [["enabled", "enabled"], ["auto", "automatic"], ["coll", "collectionInTitle"]]) this.$(id).checked = this.sync.pref(name);
			this.showFolders();
			this.$("takeover-button").hidden = true;
			return `Done. The script is off, and its ${papers} sent papers are known here.` + (missing ? ` Please add ${missing} below.` : "");
		});
	},

	async showFolders() {
		let folders = await this.sync.exportFolders();
		this.$("folders").textContent = folders.length
			? `Watching: ${folders.join(", ")}`
			: "No Kindle folder found yet. It appears in your cloud drive after your first upload from the Kindle.";
		this.$("forget").hidden = !this.sync.pref("folder");
	},

	async chooseFolder() {
		let { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
		let picker = new FilePicker();
		picker.init(window, "Choose the folder your Kindle uploads to", picker.modeGetFolder);
		if (await picker.show() == picker.returnOK) {
			this.sync.pref("folder", picker.file);
			this.showFolders();
		}
	}
};
