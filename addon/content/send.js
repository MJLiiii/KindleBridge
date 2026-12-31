/* From Zotero to the Kindle: only what the person chose, and every time they choose it. */

KindleBridge.extend({
	_onTheirWay: new Set(),

	// ---- which PDF ------------------------------------------------------------------------

	isPDF(att) {
		return att.isPDFAttachment() && att.attachmentLinkMode != Zotero.Attachments.LINK_MODE_LINKED_URL
			&& !att.deleted && !att.parentItem?.deleted;
	},

	isAnnotatedCopy(att) {
		return att.hasTag(BACK_TAG) || att.getField("title").startsWith(TITLE) || (att.attachmentFilename || "").startsWith(TITLE);
	},

	/** A chosen PDF is sent as it is. For a paper, it is the PDF that was added first; later ones are supplements. */
	pdfOf(item) {
		if (item.isAttachment()) return this.isPDF(item) ? item : null;
		if (!item.isRegularItem()) return null;
		let pdfs = Zotero.Items.get(item.getAttachments()).filter(a => this.isPDF(a) && !this.isAnnotatedCopy(a));
		pdfs.sort((a, b) => a.dateAdded < b.dateAdded ? -1 : a.dateAdded > b.dateAdded ? 1 : a.id - b.id);
		return pdfs[0] || null;
	},

	canSend(item) {
		return !!this.state && item.libraryID == Zotero.Libraries.userLibraryID && !!this.pdfOf(item);
	},

	async _withData(ids) {
		let items = await Zotero.Items.getAsync(ids);
		await Zotero.Items.loadDataTypes(items);
		let kids = items.flatMap(i => i.isRegularItem() ? i.getAttachments() : []);
		let parents = items.map(i => i.parentItemID).filter(Boolean);
		await Zotero.Items.loadDataTypes(await Zotero.Items.getAsync([...kids, ...parents]));
		return items;
	},

	plain(text, also = "") {
		let count = t => (t.match(/[\p{L}\p{N}]/gu) || []).length;
		let simple = text.normalize("NFKD").replace(/[^\x00-\x7f]/g, "");
		if (count(simple) >= count(text) / 2) text = simple;     // Chinese, Greek and so on stay as they are
		return text.replace(new RegExp(`[^\\p{L}\\p{N}\\p{M} ${also}]+`, "gu"), " ").replace(/\s+/g, " ").trim();
	},

	collectionPath(id) {
		let names = [];
		for (let c = Zotero.Collections.get(id), n = 0; c && n < 20; c = c.parentID && Zotero.Collections.get(c.parentID), n++) {
			names.unshift(this.plain(c.name, "&+\\-").replace(/^[ -]+|[ -]+$/g, ""));
		}
		return names.filter(Boolean).join(" - ");
	},

	/** Readable on the Kindle, and ends in the Zotero key so that it can come home. */
	kindleName(att) {
		let src = att.parentItem || att;
		let cut = (text, n) => [...text].slice(0, n).join("").replace(/^[ -]+|[ -]+$/g, "");
		let who = "", year = "";
		if (src.isRegularItem()) {
			let c = src.getCreators()[0];
			who = c ? this.plain(c.lastName || c.firstName || "") : "";
			year = (src.getField("date", true) || "").match(/\b(1[5-9]|20)\d\d\b/)?.[0] || "";
		}
		let title = this.plain(src.getDisplayTitle().replace(/<\/?[a-z]+[^>]*>/gi, "").replace(/\.pdf$/i, ""));
		let short = cut([who, year, title].filter(Boolean).join(" "), 60) || "Paper";
		if (this.pref("collectionInTitle")) {
			let where = src.getCollections().map(id => this.collectionPath(id)).filter(Boolean).sort();
			if (where.length) short = `${cut(where[0], 60)} - ${short}`;
		}
		return `${short} zk${att.key}.pdf`;
	},

	// ---- sending --------------------------------------------------------------------------

	/** Right-click > Send to Kindle. */
	async sendItems(items) {
		if (this.missing()) {
			this.popup(`Please add ${this.missing()} first.`);
			this.openSettings();
			return;
		}
		let papers = new Map(), without = 0;
		for (let item of await this._withData(items.map(i => i.id))) {
			let att = this.canSend(item) && this.pdfOf(item);
			if (att) papers.set(att.key, att);
			else if (item.isRegularItem()) without++;
		}
		// A second click while a paper is still being sent is not a wish for two copies.
		papers = [...papers.values()].filter(a => !this._onTheirWay.has(a.key));
		if (!papers.length || (papers.length > MANY && !this._confirm(`Send ${papers.length} papers to your Kindle?`))) return;

		for (let att of papers) this._onTheirWay.add(att.key);
		let count = n => n == 1 ? "1 paper" : `${n} papers`;
		let window = this.popup(`Sending ${count(papers.length)}…`, 0), text;
		try {
			let before = this._sending;
			this._sending = (async () => {
				await before;
				return this._send(papers);
			})();
			let { sent, problems } = await this._sending;
			text = sent == papers.length ? `${count(sent)} sent to your Kindle.` : [`${sent} of ${count(papers.length)} sent.`, ...problems.slice(0, 3)].join(" ");
			if (problems.length > 3) text += " The rest is in Settings > KindleBridge.";
			if (without) text += ` Skipped ${count(without)} without a PDF.`;
		}
		finally {
			for (let att of papers) this._onTheirWay.delete(att.key);
			window?.close();
		}
		this.popup(text, text.length > 80 ? 20 : 9);
	},

	_confirm(text) {
		return Services.prompt.confirm(Zotero.getMainWindow(), "KindleBridge", text);
	},

	/** Never throws. One bad paper doesn't stop the others; trouble with the mail service does. */
	async _send(papers) {
		let sent = 0, problems = [], account;
		let problem = (text) => {
			problems.push(text);
			this.say(text);
		};
		try {
			account = await this.fullAccount();
		}
		catch (e) {
			Zotero.logError(e);
			problem("Zotero can't read the saved app password. Please save it again in Settings > KindleBridge.");
			return { sent, problems };
		}
		for (let att of papers) {
			if (this.stopped) break;
			let name = this.kindleName(att);
			try {
				if (await this._sendOne(att, name, account)) sent++;
				else problem(`${name} is too big to email, so it is in "Kindle Inbox" in your cloud drive. Import it on the Kindle.`);
			}
			catch (e) {
				Zotero.logError(e);
				if (e.unsure) problem(`${name} may not have arrived: ${e.message}. Check your Kindle, and send it again if it isn't there.`);
				else problem(`Could not send ${name}: ${e.message}.`);
				if (e instanceof KindleBridgeMail.MailError && e.kind != "paper") break;
			}
		}
		return { sent, problems };
	},

	/** True if it was emailed, false if it was put in the cloud drive. */
	async _sendOne(att, name, account) {
		let state = this.state, key = att.key, before = state.sent[key];
		let path = await att.getFilePathAsync();
		if (!path) throw new Problem("the PDF is not on this computer. Open it in Zotero once to download it");
		let why = await this.unusable(att, path);
		if (why) throw new Problem(why);
		let bytes = await IOUtils.read(path);
		this._words.delete(key);                     // the PDF may have changed since the last time
		// A fresh record, so that notes on this new copy are added next to earlier ones and don't replace them.
		let record = {
			name, when: Date.now(), parent: att.parentItemKey || null,
			original: await IOUtils.computeHexDigest(path, "sha256")
		};
		if (bytes.length > this.pref("emailLimitMB") * 1e6) {
			let folder = (await this.driveRoots())[0];
			if (!folder) throw new Problem("it is too big to email, and there is no cloud drive on this computer");
			let inbox = PathUtils.join(folder, "Kindle Inbox");
			await IOUtils.makeDirectory(inbox, { ignoreExisting: true });
			await IOUtils.copy(path, PathUtils.join(inbox, name));
			state.sent[key] = record;
			await this.save();
			return false;
		}
		try {
			await KindleBridgeMail.send(account, {
				to: this.pref("kindleEmail").trim(), name, bytes,
				aboutToFinish: async () => {
					// From here on it may arrive even if the connection breaks, so its notes must find their way back.
					state.sent[key] = record;
					await this.save();
				}
			});
		}
		catch (e) {
			if (!e.unsure) {
				if (before) state.sent[key] = before;
				else delete state.sent[key];
				await this.save();
			}
			throw e;
		}
		this.say(`Sent: ${name}`);
		await this.save();
		return true;
	},

	/** Why Amazon would reject this file, or null. Zotero sometimes saves a web page as a PDF. */
	async unusable(att, path) {
		let start = await IOUtils.read(path, { maxBytes: 1024 });
		if (!String.fromCharCode(...start).includes("%PDF-")) return "the file in Zotero is not a real PDF";
		try {
			await this._timeout(60000, Zotero.PDFWorker.getFullText(att.id, 1, true), "slow");
		}
		catch (e) {
			if (e.name == "PasswordException") return "the PDF is locked with a password";
			if (e.name == "InvalidPDFException") return "the PDF is damaged";
			Zotero.logError(e);          // Zotero can't read it, but the Kindle may
		}
		return null;
	},

	async sendTest() {
		let missing = this.missing();
		if (missing) throw new Problem(`Please add ${missing} first.`);
		await KindleBridgeMail.send(await this.fullAccount(), {
			to: this.pref("kindleEmail").trim(), name: TEST_NAME + ".pdf", bytes: this._testPage()
		});
		this.state.tested = true;
		this.say("Test page sent.");
		await this.save();
	},

	_testPage() {
		let lines = [[20, 700, "It works: this page came from Zotero."], [14, 650, "To test the way back:"],
			[14, 624, "1. Highlight this sentence."], [14, 598, "2. Tap Share, choose your cloud drive, then tap Upload."],
			[14, 572, "3. Zotero shows a message within a few minutes."]];
		let text = lines.map(([size, y, t]) => `BT /F1 ${size} Tf 72 ${y} Td (${t}) Tj ET`).join("\n");
		let out = "%PDF-1.4\n", at = [];
		for (let [n, body] of ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
			"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
			`<</Length ${text.length}>>\nstream\n${text}\nendstream`,
			"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"].entries()) {
			at.push(out.length);
			out += `${n + 1} 0 obj\n${body}\nendobj\n`;
		}
		let xref = out.length;
		out += `xref\n0 6\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, "0") + " 00000 n \n").join("")}`
			+ `trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
		return new TextEncoder().encode(out);
	}
});
