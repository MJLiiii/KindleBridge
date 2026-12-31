/* Moving over from the plugin's earlier name, "Kindle Sync". */

var OLD_PLUGIN = "kindle-sync@zotero-kindle-sync";

KindleBridge.extend({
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
	}
});
