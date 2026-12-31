/* Settings, history, timing, and one sync at a time. The other files add their part with extend(). */

var TITLE = "Kindle annotated";
var BACK_TAG = "from-kindle";          // put on what comes back; never the sending tag
var TEST_NAME = "KindleBridge test page";
var KEY = /zk([23456789ABCDEFGHIJKLMNPQRSTUVWXYZ]{8})(?![A-Z0-9])/i;
var HOLD = 20;                         // more papers than this at once need a yes
var UNSURE = "uncertain, check the Kindle";
var DAY = 86400000;

/** wait: it may still work later, so the paper keeps its tag. */
var Problem = class Problem extends Error {
	constructor(text, wait = false) {
		super(text);
		this.wait = wait;
	}
};

KindleBridge = {
	Mail: KindleBridgeMail,

	/** Add methods from another file. Keeps getters as getters. */
	extend(part) {
		Object.defineProperties(this, Object.getOwnPropertyDescriptors(part));
	},

	state: null,
	running: null,
	waiting: 0,
	_timers: new Set(),
	_words: new Map(),

	// ---- settings -------------------------------------------------------------------------

	pref(name, value) {
		return value === undefined
			? Zotero.Prefs.get("kindlebridge." + name)
			: Zotero.Prefs.set("kindlebridge." + name, value);
	},

	account() {
		let user = this.pref("smtpUser").trim();
		let known = KindleBridgeMail.services[user.split("@").pop().toLowerCase()];
		return {
			user,
			host: this.pref("smtpHost").trim() || known?.[0] || "",
			port: this.pref("smtpHost").trim() ? this.pref("smtpPort") : known?.[1] || 465
		};
	},

	/** What is still missing before anything can be sent, in words, or "". */
	missing() {
		let { user, host } = this.account();
		if (!/^[^\s@<>]+@[^\s@<>]+$/.test(user)) return "your email address";
		if (!host) return "your outgoing mail server";
		if (!this.pref("password")) return "an app password";
		if (!/^[^\s@<>]+@[^\s@<>]+$/.test(this.pref("kindleEmail").trim())) return "your Kindle's email address";
		return "";
	},

	/** The password is encrypted with a key that the operating system keeps. */
	async savePassword(text) {
		text = text.trim();
		if (/@(gmail|googlemail)\.com$/i.test(this.pref("smtpUser").trim())) text = text.replace(/\s/g, "");
		if (!text) {
			this.pref("password", "");
			return true;
		}
		let value;
		try {
			value = await Zotero.OSKeyStore.encrypt(text);
		}
		catch (e) {
			Zotero.logError(e);
			if (!Zotero.OSKeyStore.confirmUnencryptedFallback()) return false;
			value = text;
		}
		this.pref("password", value);
		return true;
	},

	async fullAccount() {
		return { ...this.account(), password: await Zotero.OSKeyStore.decrypt(this.pref("password")) };
	},

	// ---- history --------------------------------------------------------------------------

	get stateFile() {
		return PathUtils.join(Zotero.DataDirectory.dir, "kindlebridge.json");
	},

	async load() {
		let empty = { sent: {}, seen: {}, failed: {}, told: {}, noPDF: {}, skipped: {}, approved: {}, log: [] };
		let there = false;
		for (let file of [this.stateFile, this.stateFile + ".bak"]) {
			if (!await IOUtils.exists(file)) continue;
			there = true;
			try {
				let data = await IOUtils.readJSON(file);
				if (data && typeof data.sent == "object") {
					this.state = { ...empty, ...data };
					return;
				}
			}
			catch (e) {
				Zotero.logError(e);
			}
		}
		// Starting again with an empty history could send everything twice.
		if (there) throw new Problem(`the list of sent papers can't be read (${this.stateFile})`);
		this.state = empty;
	},

	async save() {
		await IOUtils.writeJSON(this.stateFile, this.state, {
			tmpPath: this.stateFile + ".tmp", backupFile: this.stateFile + ".bak", flush: true
		});
		this._changed();
	},

	say(text) {
		Zotero.debug("KindleBridge: " + text);
		if (!this.state) return;
		this.state.log.push([Date.now(), text]);
		this.state.log = this.state.log.slice(-200);
		this._changed();
	},

	/** Log it and show it, at most once a day for the same text. */
	notify(text, { quiet = false } = {}) {
		let day = DAY, told = this.state?.told || {};
		for (let key in told) {
			if (Date.now() - told[key] > day) delete told[key];
		}
		if (told[text]) return;
		told[text] = Date.now();
		this.say(text);
		if (quiet) return;
		this.popup(text);
	},

	popup(text) {
		try {
			let w = new Zotero.ProgressWindow({ closeOnClick: true });
			w.changeHeadline("KindleBridge");
			w.addDescription(text);
			w.show();
			w.startCloseTimer(9000);
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	// ---- life cycle -----------------------------------------------------------------------

	async start(fresh) {
		try {
			await this.moveFromKindleSync();
			await this.load();
		}
		catch (e) {
			this.broken = e.message;
			this.popup(`KindleBridge is off: ${e.message}`);
			return;
		}
		if (this.stopped) return;
		this._observer = Zotero.Notifier.registerObserver({
			notify: (event, type, ids, extra) => {
				// Our own result tags must not start another sync.
				if (type == "item-tag" && event == "add"
					&& ids.some(id => !extra?.[id]?.tag || this._isTag(extra[id].tag))) this._soon(8000);
			}
		}, ["item-tag"], "kindlebridge");
		this._every();
		this._soon(20000);
		let script = await this.scriptStatus();
		if (script.history && !this.state.tookOver && !this.pref("askedTakeOver")) {
			await Zotero.uiReadyPromise;
			this.pref("askedTakeOver", true);
			this.openSettings();
		}
		else if (fresh && this.missing()) {
			await Zotero.uiReadyPromise;
			this.openSettings();
		}
	},

	stop() {
		this.stopped = true;
		for (let t of this._timers) clearTimeout(t);
		this._timers.clear();
		if (this._observer) Zotero.Notifier.unregisterObserver(this._observer);
	},

	/** Refresh the settings page. A page that has gone must never stop a sync. */
	_changed() {
		try {
			this.onChange?.();
		}
		catch {
			this.onChange = null;
		}
	},

	_later(ms, job) {
		let t = setTimeout(() => {
			this._timers.delete(t);
			if (!this.stopped) job();
		}, ms);
		this._timers.add(t);
		return t;
	},

	_every() {
		this._later(Math.max(1, this.pref("everyMinutes")) * 60000, () => {
			this.sync();
			this._every();
		});
	},

	/** Sync shortly after a change. Several changes together lead to one sync. */
	_soon(ms) {
		if (this._soonTimer) {
			clearTimeout(this._soonTimer);
			this._timers.delete(this._soonTimer);
		}
		this._soonTimer = this._later(ms, () => {
			this._soonTimer = null;
			this.sync();
		});
	},

	openSettings() {
		Zotero.Utilities.Internal.openPreferences(this.paneID);
	},

	async syncNow() {
		this._done = 0;
		let failed = await this.sync({ asked: true });
		if (this.broken || failed === null) return;
		let sent = this._done;
		this.popup(failed ? "Something needs attention. See Settings > KindleBridge."
			: sent ? `${sent} paper${sent == 1 ? "" : "s"} sent.` : "Everything is up to date.");
	},

	/**
	 * One sync at a time. asked = a person is waiting, so don't hold back after an earlier failure.
	 * Returns the number of failures, or null if nothing was tried.
	 */
	async sync(options = {}) {
		if (this.stopped || !this.state) return null;
		while (this.running) {
			if (!options.asked) return null;
			await this.running;
		}
		this.running = this._sync(options);
		try {
			return await this.running;
		}
		finally {
			this.running = null;
			this._changed();
		}
	},

	async _sync({ asked = false, many = false, only = null }) {
		let failed = 0;
		if (!this.pref("enabled")) {
			if (asked) this.popup("KindleBridge is switched off. Switch it on in Settings > KindleBridge.");
			return null;
		}
		if ((await this.scriptStatus()).on) {
			let text = "The old sync script is still running, so the plugin does nothing yet. Open Settings > KindleBridge to switch over.";
			asked ? this.popup(text) : this.notify(text);
			return null;
		}
		for (let e of Object.values(this.state.sent)) {     // Zotero may have been closed mid-send
			if (e.state == UNSURE && !e.told) {
				e.told = true;
				this.notify(`This paper may not have arrived: ${e.name}. Check the Kindle. ${this._howAgain()}`);
			}
		}
		await this._settleAll();
		let steps = [["sending", () => this._send({ asked, many, only })]];
		if (!only) {
			steps.push(["receiving", () => this._receive()]);
			steps.push(["looking for missing PDFs", () => this._findPDFs()]);
			steps.push(["sending", () => this._askTwins(asked)]);
		}
		for (let [what, step] of steps) {            // trouble in one direction must not stop the other
			try {
				failed += await step();
			}
			catch (e) {
				failed++;
				Zotero.logError(e);
				this.notify(`Trouble while ${what}: ${e.message}`);
			}
		}
		if (!only) this.state.last = { time: Date.now(), failed };
		await this.save();
		return failed;
	}
};
