/* Moving over from what came before KindleBridge: a stand-alone script and the plugin "Kindle Sync". */

var OLD_PLUGIN = "kindle-sync@zotero-kindle-sync";

KindleBridge.extend({
	// ---- the plugin "Kindle Sync" ---------------------------------------------------------

	/**
	 * KindleBridge was called Kindle Sync before. Take over its settings and its list of sent papers,
	 * then remove it, so that two plugins never send the same paper.
	 */
	async moveFromKindleSync() {
		let { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
		let old = await AddonManager.getAddonByID(OLD_PLUGIN);
		if (old?.isActive) {
			let sending = Zotero.KindleSync?.running;       // a paper on its way must end up in the list
			if (sending) await this._timeout(600000, sending, "the plugin Kindle Sync is still busy").catch(Zotero.logError);
			await old.disable();
		}
		let history = PathUtils.join(Zotero.DataDirectory.dir, "kindle-sync.json");
		let branch = Services.prefs.getBranch("extensions.zotero.kindlesync.");
		if (!await IOUtils.exists(this.stateFile)) {
			// The backup goes first: with only half of this done, the next start finds a complete list or none.
			for (let end of [".bak", ""]) {
				if (await IOUtils.exists(history + end)) await IOUtils.copy(history + end, this.stateFile + end);
			}
			for (let name of branch.getChildList("")) {
				if (branch.prefHasUserValue(name)) this.pref(name, Zotero.Prefs.get("kindlesync." + name));
			}
		}
		if (old) await old.uninstall();
		branch.deleteBranch("");                         // it holds the encrypted app password
	},

	// ---- the stand-alone script -----------------------------------------------------------

	keychainTool: "/usr/bin/security",

	get scriptDir() {
		return PathUtils.join(this.home, ".kindle-zotero");
	},

	get scriptJob() {
		return PathUtils.join(this.home, "Library", "LaunchAgents", "local.kindle-zotero.plist");
	},

	/** on: it still runs by itself. history: it has a list of sent papers. */
	async scriptStatus() {
		return {
			on: Zotero.isMac && await IOUtils.exists(this.scriptJob),
			history: await IOUtils.exists(PathUtils.join(this.scriptDir, "state.json"))
		};
	},

	async _run(command, ...args) {
		let { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
		let proc = await Subprocess.call({ command, arguments: args });
		let read = async () => {
			let out = "", part;
			while ((part = await proc.stdout.readString())) out += part;
			let { exitCode } = await proc.wait();
			if (exitCode) throw new Problem(`${PathUtils.filename(command)} stopped with code ${exitCode}`);
			return out;
		};
		return this._timeout(150000, read(), `${PathUtils.filename(command)} did not finish`);
	},

	async _scriptHistory() {
		for (let name of ["state.json", "state.json.bak"]) {
			try {
				let old = await IOUtils.readJSON(PathUtils.join(this.scriptDir, name));
				if (old?.sent) return old;
			}
			catch (e) {
				Zotero.logError(e);
			}
		}
		throw new Problem("the script's list of sent papers can't be read, so nothing was switched");
	},

	/** Stop the script, then copy its history and settings. Nothing of the script is deleted. */
	async takeOver() {
		if (!this.state) throw new Problem(this.broken || "KindleBridge has not started yet.");
		while (this.running) await this.running;
		await this._scriptHistory();            // nothing is switched off unless this can be read
		if ((await this.scriptStatus()).on) {
			try {
				// Its own switch waits until a paper that is being sent has gone.
				await this._run("/bin/bash", PathUtils.join(this.scriptDir, "kz"), "unschedule");
			}
			catch (e) {
				Zotero.logError(e);
			}
			if ((await this.scriptStatus()).on) {
				let uid = (await this._run("/usr/bin/id", "-u")).trim();
				await this._run("/bin/launchctl", "bootout", `gui/${uid}/local.kindle-zotero`);
				await IOUtils.move(this.scriptJob, PathUtils.join(this.scriptDir, "schedule-switched-off.plist"));
			}
		}
		let old = await this._scriptHistory();
		for (let key in old.sent) {
			if (typeof old.sent[key].when == "string") old.sent[key].when = Date.parse(old.sent[key].when.replace(" ", "T"));
		}
		this.state.sent = { ...old.sent, ...this.state.sent };
		this.state.seen = { ...old.seen, ...this.state.seen };
		let c = {};
		try {
			c = await IOUtils.readJSON(PathUtils.join(this.scriptDir, "config.json"));
		}
		catch (e) {
			Zotero.logError(e);
		}
		if (c.smtp_user) this.pref("smtpUser", c.smtp_user);
		if (c.kindle_email) this.pref("kindleEmail", c.kindle_email);
		if (c.smtp_host && !KindleBridgeMail.services[(c.smtp_user || "").split("@").pop().toLowerCase()]) {
			this.pref("smtpHost", c.smtp_host);
			this.pref("smtpPort", Number(c.smtp_port) || 465);
		}
		if (c.tag) this.pref("tag", c.tag);
		if (c.collection_in_title === false) this.pref("collectionInTitle", false);
		this.pref("automatic", c.automatic === true && !c.collection);
		if (c.drive_in) this.pref("folder", c.drive_in);
		if (Zotero.isMac && c.smtp_user && !this.pref("password")) {
			try {
				let word = (await this._run(this.keychainTool, "find-generic-password", "-s", "local.kindle-zotero", "-a", c.smtp_user, "-w")).trim();
				if (word) await this.savePassword(word);
			}
			catch (e) {
				Zotero.logError(e);
			}
		}
		this.state.tookOver = Date.now();
		this.pref("enabled", true);
		this.say(`Took over from the script: ${Object.keys(old.sent).length} papers were sent before.`);
		await this.save();
		return { papers: Object.keys(old.sent).length, missing: this.missing() };
	}
});
