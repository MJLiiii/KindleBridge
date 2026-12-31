/* Which papers are meant: tags, results on tags, missing PDFs, and papers that are in Zotero twice. */

KindleBridge.extend({
	isPaper(att) {
		return att.isPDFAttachment()
			&& att.attachmentLinkMode != Zotero.Attachments.LINK_MODE_LINKED_URL
			&& !att.deleted && !(att.parentItem && att.parentItem.deleted)
			&& !att.getField("title").startsWith(TITLE)
			&& !(att.attachmentFilename || "").startsWith(TITLE)
			&& !att.hasTag(BACK_TAG)
			&& !Object.values(this.state.sent).some(e => e.back?.key == att.key);
	},

	/** The paper itself is the PDF that was added first; later ones are supplements. */
	firstPDF(item) {
		if (item.isAttachment()) return this.isPaper(item) ? item : null;
		if (!item.isRegularItem()) return null;
		let pdfs = Zotero.Items.get(item.getAttachments()).filter(a => this.isPaper(a));
		pdfs.sort((a, b) => a.dateAdded < b.dateAdded ? -1 : a.dateAdded > b.dateAdded ? 1 : a.id - b.id);
		return pdfs[0] || null;
	},

	/** True if its only PDF is a copy that came back from the Kindle. */
	firstReturned(item) {
		return Zotero.Items.get(item.getAttachments()).some(a => !a.deleted && a.isPDFAttachment() && a.hasTag(BACK_TAG));
	},

	canSend(item) {
		return !!this.state && item.libraryID == Zotero.Libraries.userLibraryID && !!this.firstPDF(item);
	},

	async _withData(ids) {
		let items = await Zotero.Items.getAsync(ids);
		await Zotero.Items.loadDataTypes(items);
		let kids = items.flatMap(i => i.isRegularItem() ? i.getAttachments() : []);
		let parents = items.map(i => i.parentItemID).filter(Boolean);
		await Zotero.Items.loadDataTypes(await Zotero.Items.getAsync([...kids, ...parents]));
		return items;
	},

	_isTag(tag) {
		let wanted = this.pref("tag").trim().toLowerCase();
		return !!wanted && wanted != BACK_TAG && tag.trim().toLowerCase() == wanted;
	},

	_resultTag(result) {
		return `${this.pref("tag").trim() || "kindle"}-${result}`;
	},

	_howAgain() {
		return `To send it again, add the tag "${this.pref("tag").trim()}" again.`;
	},

	/**
	 * Take the sending tag off a paper and put its result on: "sent", "failed" or null for none.
	 * The tag can be on the PDF or on the paper that holds it.
	 */
	async _mark(att, result) {
		let parent = att.parentItem, places = [att];
		if (parent && this.firstPDF(parent) == att) places.unshift(parent);     // else the parent's tag is about another PDF
		let ours = ["sent", "failed"].map(r => this._resultTag(r));
		let place = places.find(i => i.getTags().some(t => this._isTag(t.tag))) || places[0];
		for (let item of places) {
			let before = JSON.stringify(item.getTags());
			for (let { tag } of item.getTags()) {
				if (this._isTag(tag) || ours.includes(tag)) item.removeTag(tag);
			}
			if (result && item == place) item.addTag(this._resultTag(result));
			if (JSON.stringify(item.getTags()) != before) await item.saveTx({ skipDateModifiedUpdate: true });
		}
	},

	/**
	 * A sent paper is settled once its tag shows the result. Until then its sending tag is the old one,
	 * not a wish to send it again. This also covers papers sent by the script or by version 2.0.
	 */
	async _settle(key) {
		let entry = this.state.sent[key];
		let att = await Zotero.Items.getByLibraryAndKeyAsync(Zotero.Libraries.userLibraryID, key);
		if (att?.deleted) return;                    // wait until it is out of the trash, or gone
		if (att) {
			await this._withData([att.id]);
			await this._mark(att, entry.state == UNSURE ? "failed" : "sent");
			entry.about = this._about(att);
		}
		entry.settled = true;
	},

	async _settleAll() {
		let changed = false;
		for (let key in this.state.sent) {
			if (this.stopped || this.state.sent[key].settled) continue;
			try {
				await this._settle(key);
				changed = true;
			}
			catch (e) {
				Zotero.logError(e);              // tried again in the next sync; not sent again before that
			}
		}
		if (changed) await this.save();
	},

	async tagged() {
		let library = Zotero.Libraries.userLibraryID;
		let found = new Map(), noPDF = new Map();
		for (let { tag } of await Zotero.Tags.getAll(library)) {
			if (!this._isTag(tag)) continue;
			let ids = await Zotero.Tags.getTagItems(library, Zotero.Tags.getID(tag));
			for (let item of await this._withData(ids)) {
				if (item.deleted || item.isNote() || item.isAnnotation()) continue;
				let att = this.firstPDF(item);
				if (att) found.set(att.key, att);
				else if (item.isRegularItem() && !this.firstReturned(item)) noPDF.set(item.key, item);
			}
		}
		this._noPDF = noPDF;
		for (let key in this.state.noPDF) {
			if (!noPDF.has(key)) delete this.state.noPDF[key];
		}
		return [...found.values()];
	},

	/** Zotero's own Find Full Text for tagged papers without a PDF: now, a day later, then weekly. */
	async _findPDFs() {
		let tries = 0;
		for (let [key, item] of this._noPDF || []) {
			let entry = this.state.noPDF[key];
			if (typeof entry != "object") entry = this.state.noPDF[key] = { times: 0, next: 0 };
			if (this.stopped || tries >= 3 || entry.times >= 4 || entry.next > Date.now()) continue;
			let title = item.getDisplayTitle(), found = false;
			if (Zotero.Attachments.canFindFileForItem(item)) {
				tries++;
				this.progress = `Looking for a PDF: ${title}`;
				this._changed();
				try {
					found = await this._timeout(90000, Zotero.Attachments.addAvailableFile(item), "the search took too long");
				}
				catch (e) {
					Zotero.logError(e);
				}
				finally {
					this.progress = "";
				}
			}
			entry.times++;
			entry.next = Date.now() + (entry.times == 1 ? DAY : 7 * DAY);
			if (found && found.isPDFAttachment()) {
				this.say(`Found a PDF, sending it soon: ${title}`);
				this._soon(1000);
			}
			else if (entry.times == 1) {              // say it once
				this.notify(`No PDF found for: ${title}. It is sent once you add one.`);
			}
			await this.save();
		}
		return 0;
	},

	// ---- papers that are in Zotero twice --------------------------------------------------

	_about(att) {
		let src = att.parentItem || att, letters = t => this.plain(t || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
		let regular = src.isRegularItem(), c = regular && src.getCreators()[0];
		let doi = regular && (src.getField("DOI") || src.getExtraField("DOI"));
		return {
			doi: (doi && Zotero.Utilities.cleanDOI(doi) || "").toLowerCase(),
			title: letters(src.getDisplayTitle().replace(/<\/?[a-z]+[^>]*>/gi, "").replace(/\.pdf$/i, "")),
			who: c ? letters(c.lastName || c.firstName) : ""
		};
	},

	/** What was sent before, by its details in Zotero now, or as they were if it is gone. */
	async _sentBefore() {
		let list = [];
		for (let [key, entry] of Object.entries(this.state.sent)) {
			let att = await Zotero.Items.getByLibraryAndKeyAsync(Zotero.Libraries.userLibraryID, key), about = entry.about;
			if (att) {
				await this._withData([att.id]);
				about = this._about(att);
			}
			if (about) list.push({ key, entry, about, parent: att?.parentItemKey || entry.parent });
		}
		return list;
	},

	/** The sent paper that has the same DOI, or the same title and no other first author. */
	_twin(att, before) {
		let me = this._about(att), parent = att.parentItemKey;
		return before.find(({ key, about, parent: other }) => {
			if (key == att.key || (parent && parent == other)) return false;
			if (me.doi && me.doi == about.doi) return true;
			return [...me.title].length >= 8 && me.title == about.title && !(me.who && about.who && me.who != about.who);
		});
	},

	_twinQuestion(twins) {
		let line = ({ att, twin }) => `"${(att.parentItem || att).getDisplayTitle()}" (sent ${new Date(twin.entry.when).toLocaleDateString()})`;
		if (twins.length == 1) return `This looks like a paper that was already sent: ${line(twins[0])}. Send it anyway?`;
		return "These look like papers that were already sent:\n\n" + twins.slice(0, 10).map(line).join("\n")
			+ (twins.length > 10 ? `\nand ${twins.length - 10} more` : "") + "\n\nSend them anyway?";
	},

	_ask(text) {
		let window = Zotero.getMainWindow();
		if (!window) return null;                    // ask when Zotero's window is open again
		return Zotero.Prompt.confirm({ window, title: "KindleBridge", text, button0: "Send Anyway", button1: "Don't Send", defaultButton: 1 }) == 0;
	},

	/** Asked last, so that an unanswered question holds nothing else up. */
	async _askTwins(asked) {
		let twins = this._twins || [];
		this._twins = [];
		if (!twins.length || this.stopped) return 0;
		let yes = this._ask(this._twinQuestion(twins));
		if (yes === null || this.stopped) return 0;
		for (let { att } of twins) {
			if (yes) this.state.approved[att.key] = true;
			else {
				await this._mark(att, null);
				this.state.skipped[att.key] = true;
				this.say(`Not sent, because it was sent before: ${this.kindleName(att)}`);
			}
		}
		await this.save();
		return yes ? this._send({ asked, only: twins.map(t => t.att) }) : 0;
	},

	/** Papers added since automatic sending was switched on. */
	async added() {
		if (!this.pref("automatic")) {
			delete this.state.since;
			return [];
		}
		if (!this.state.since) {
			this.state.since = Zotero.Date.dateToSQL(new Date(), true);
			return [];
		}
		let ids = await Zotero.DB.columnQueryAsync(
			"SELECT itemID FROM itemAttachments JOIN items USING (itemID) "
			+ "WHERE libraryID=? AND contentType='application/pdf' AND dateAdded > ?",
			[Zotero.Libraries.userLibraryID, this.state.since]
		);
		return (await this._withData(ids)).filter((att) => {
			if (!this.isPaper(att)) return false;
			let first = att.parentItem ? this.firstPDF(att.parentItem) : att;
			return first == att;
		});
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
	}
});
