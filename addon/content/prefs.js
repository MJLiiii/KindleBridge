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
		$("check").addEventListener("click", () => sync.receive({ asked: true }));
		$("save").addEventListener("click", () => this.savePassword());
		$("test").addEventListener("click", () => this.test());
		$("choose").addEventListener("click", () => this.chooseFolder());
		$("forget").addEventListener("click", () => {
			sync.pref("folder", "");
			this.showFolders();
		});
		for (let id of ["user", "kindle", "host"]) {
			$(id).addEventListener("change", () => setTimeout(() => this.refresh(), 50));    // after the setting is stored
		}
		for (let a of document.querySelectorAll("#kindlebridge-pane-box a[data-url]")) {
			a.addEventListener("click", (e) => {
				e.preventDefault();
				Zotero.launchURL(a.dataset.url);
			});
		}
		this.refresh();
		this.showFolders();
	},

	refresh() {
		let { sync, $ } = this, state = sync.state;
		if (!$("log")) return;
		let user = sync.pref("smtpUser").trim(), known = sync.Mail.services[user.split("@").pop().toLowerCase()];
		for (let e of document.querySelectorAll(".ks-server")) e.hidden = !user.includes("@") || (!!known && !sync.pref("smtpHost"));
		$("password").placeholder = sync.pref("password") ? "Saved" : "";
		let missing = sync.missing();
		$("status").hidden = !missing;
		$("status").textContent = missing ? `To start, add ${missing}.` : "";
		$("check").disabled = !!sync.receiving;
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
