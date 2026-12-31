/* Settings, history, messages and timing. The other files add their part with extend(). */

var TITLE = "Kindle annotated";
var BACK_TAG = "from-kindle";
var TEST_NAME = "KindleBridge test page";
var KEY = /zk([23456789ABCDEFGHIJKLMNPQRSTUVWXYZ]{8})(?![A-Z0-9])/i;
var MANY = 20;                         // more papers than this at once need a yes
var DAY = 86400000;

var Problem = class Problem extends Error {};

KindleBridge = {
	Mail: KindleBridgeMail,

	/** Add methods from another file. Keeps getters as getters. */
	extend(part) {
		Object.defineProperties(this, Object.getOwnPropertyDescriptors(part));
	},

	state: null,
	receiving: null,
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

	/**
	 * The history tells which paper an annotated copy belongs to. It never decides what may be sent,
	 * so if it is damaged, the plugin goes on with an empty one.
	 */
	async load() {
		let data = null;
		for (let file of [this.stateFile, this.stateFile + ".bak"]) {
			if (data || !await IOUtils.exists(file)) continue;
			try {
				let found = await IOUtils.readJSON(file);
				if (found && typeof found.sent == "object") data = found;
			}
			catch (e) {
				Zotero.logError(e);
				await IOUtils.copy(file, file + ".damaged").catch(Zotero.logError);
			}
		}
		let { sent = {}, seen = {}, told = {}, log = [], tested = false } = data || {};
		this.state = { sent, seen, told, log, tested };
	},

	/** Sending and receiving can happen together, so writes wait for each other. */
	save() {
		let write = () => IOUtils.writeJSON(this.stateFile, this.state, {
			tmpPath: this.stateFile + ".tmp", backupFile: this.stateFile + ".bak", flush: true
		});
		this._saving = (this._saving || Promise.resolve()).catch(() => {}).then(write);
		return this._saving;
	},

	say(text) {
		Zotero.debug("KindleBridge: " + text);
		if (!this.state) return;
		this.state.log.push([Date.now(), text]);
		this.state.log = this.state.log.slice(-200);
		this._changed();
	},

	/** Log it and show it, at most once a day for the same text. */
	notify(text) {
		let told = this.state.told;
		for (let key in told) {
			if (Date.now() - told[key] > DAY) delete told[key];
		}
		if (told[text]) return;
		told[text] = Date.now();
		this.say(text);
		this.popup(text);
	},

	/** Show a message in the corner. With seconds = 0 it stays until close() or a click. */
	popup(text, seconds = 9) {
		try {
			let w = new Zotero.ProgressWindow({ closeOnClick: true });
			w.changeHeadline("KindleBridge");
			w.addDescription(text);
			w.show();
			if (seconds) w.startCloseTimer(seconds * 1000);
			return w;
		}
		catch (e) {
			Zotero.logError(e);
			return null;
		}
	},

	// ---- life cycle -----------------------------------------------------------------------

	async start(fresh) {
		// Settings of versions that sent papers by tag.
		for (let name of ["enabled", "tag", "automatic", "waitSeconds", "dailyLimit", "askedTakeOver"]) {
			Services.prefs.clearUserPref("extensions.zotero.kindlebridge." + name);
		}
		await this.load();
		if (this.stopped) return;
		this._later(20000, () => this.receive());
		this._every();
		if (fresh && this.missing()) {
			await Zotero.uiReadyPromise;
			this.openSettings();
		}
	},

	stop() {
		this.stopped = true;
		for (let t of this._timers) clearTimeout(t);
		this._timers.clear();
	},

	/** Refresh the settings page. A page that has gone must not break anything. */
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
			this.receive();
			this._every();
		});
	},

	openSettings() {
		Zotero.Utilities.Internal.openPreferences(this.paneID);
	},

	_timeout(ms, promise, text) {
		let timer;
		return Promise.race([promise, new Promise((_, no) => {
			timer = setTimeout(() => no(new Problem(text)), ms);
		})]).finally(() => clearTimeout(timer));
	}
};
