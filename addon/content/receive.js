/* From the Kindle back to Zotero, through the folder of a cloud drive. */

KindleBridge.extend({
	get home() {
		return Services.dirsvc.get("Home", Ci.nsIFile).path;
	},

	async _list(folder, must = false) {
		try {
			return (await this._timeout(60000, IOUtils.getChildren(folder), `${folder} did not answer`)).sort();
		}
		catch (e) {
			if (must) throw e;
			return [];
		}
	},

	async _isFolder(path) {
		try {
			return (await IOUtils.stat(path)).type == "directory";
		}
		catch {
			return false;
		}
	},

	/** Google Drive and OneDrive folders, whatever language they are in. */
	async driveRoots() {
		let roots = [], home = this.home;
		if (Zotero.isMac) {
			let cloud = await this._list(PathUtils.join(home, "Library", "CloudStorage"));
			for (let account of cloud) {
				let name = PathUtils.filename(account);
				if (name.startsWith("GoogleDrive-")) {
					let inside = [];
					for (let p of await this._list(account)) {
						if (!PathUtils.filename(p).startsWith(".") && await this._isFolder(p)) inside.push(p);
					}
					let mine = inside.filter(p => PathUtils.filename(p) == "My Drive");
					roots.push(...mine.length ? mine : inside);       // "My Drive" has other names in other languages
				}
				else if (name.startsWith("OneDrive")) roots.push(account);
			}
		}
		let maybe = [["My Drive"], ["Google Drive", "My Drive"], ["OneDrive"]].map(p => PathUtils.join(home, ...p));
		if (Zotero.isWin) {
			for (let letter of "DEFGHIJKLMNOPQRSTUVWXYZ") maybe.push(`${letter}:\\My Drive`);
		}
		for (let p of maybe) {
			if (await this._isFolder(p)) roots.push(p);
		}
		return [...new Set(roots)];
	},

	/** The chosen folder, and every folder with "Kindle" in its name in a cloud drive. Each model uses its own, such as "Kindle Scribe". */
	async exportFolders() {
		let found = new Set(), chosen = this.pref("folder");
		if (chosen && await this._isFolder(chosen)) found.add(chosen);
		for (let root of await this.driveRoots()) {
			for (let place of [root, PathUtils.join(root, "Documents")]) {
				for (let p of await this._list(place)) {
					let name = PathUtils.filename(p);
					if (/kindle/i.test(name) && name != "Kindle Inbox" && await this._isFolder(p)) found.add(p);
				}
			}
		}
		return [...found];
	},

	async _pdfsIn(folder, depth = 0) {
		let out = [];
		for (let path of await this._list(folder, depth == 0)) {
			let info;
			try {
				info = await IOUtils.stat(path);
			}
			catch {
				continue;                        // moved or deleted while we were looking
			}
			if (info.type == "directory") {
				if (depth < 6) out.push(...await this._pdfsIn(path, depth + 1));
			}
			else if (/\.pdf$/i.test(path)) out.push({ path, size: info.size, time: info.lastModified });
		}
		return out;
	},

	/** False while the cloud app is still writing the file. */
	async _settled({ path, size, time }) {
		if (Date.now() - time < 5000) await Zotero.Promise.delay(2000);
		let head = await this._timeout(120000, IOUtils.read(path, { maxBytes: 1024 }), "the cloud drive did not answer");
		let tail = await IOUtils.read(path, { offset: Math.max(0, size - 2048) });
		let text = bytes => Array.from(bytes, b => String.fromCharCode(b)).join("");
		let now = await IOUtils.stat(path);
		return text(head).includes("%PDF-") && text(tail).includes("%%EOF") && now.size == size && now.lastModified == time;
	},

	/** The words on the first two pages. */
	async _wordsOf(path) {
		let buf = new Uint8Array(await IOUtils.read(path)).buffer;
		let result = await this._timeout(60000, Zotero.PDFWorker._enqueue(
			() => Zotero.PDFWorker._query("pdf.getFulltext", { buf, maxPages: 2 }, [buf]), true
		), "Zotero could not read the PDF in time");
		return new Set(result.text.toLowerCase().match(/[\p{L}\p{N}_]{4,}/gu) || []);
	},

	/** Which sent paper is this? By the key in its name, else by the text on its first pages. */
	async match(path) {
		let key = PathUtils.filename(path).match(KEY)?.[1].toUpperCase();
		if (key && this.state.sent[key]) return key;
		let mine;
		try {
			mine = await this._wordsOf(path);
		}
		catch (e) {
			Zotero.logError(e);
			return null;
		}
		if (mine.size <= 40) return null;
		let scores = [];
		for (let k in this.state.sent) {
			let words = this._words.get(k);
			if (!words) {
				let att = Zotero.Items.getByLibraryAndKey(Zotero.Libraries.userLibraryID, k);
				let file = att && await att.getFilePathAsync();
				if (!file) continue;
				try {
					words = await this._wordsOf(file);
				}
				catch {
					continue;
				}
				this._words.set(k, words);
			}
			scores.push([this._alike(mine, words), k]);
		}
		scores.sort((a, b) => b[0] - a[0]);
		if (!scores.length || scores[0][0] <= 0.8) return null;
		// The same paper can be in Zotero twice. Either will do then, so take the one sent last.
		let close = scores.filter(s => s[0] >= 0.6).map(s => s[1]), best = this._words.get(close[0]);
		if (close.some(k => this._alike(best, this._words.get(k)) < 0.98)) return null;
		return close.sort((a, b) => new Date(this.state.sent[b].when) - new Date(this.state.sent[a].when))[0];
	},

	_alike(a, b) {
		let both = [...a].filter(w => b.has(w)).length;
		return both / (a.size + b.size - both);
	},

	async _originalHash(key) {
		if (this.state.sent[key].original) return this.state.sent[key].original;
		let att = Zotero.Items.getByLibraryAndKey(Zotero.Libraries.userLibraryID, key);
		let file = att && await att.getFilePathAsync();
		return file ? IOUtils.computeHexDigest(file, "sha256") : "gone " + key;
	},

	/** Look for annotated copies now. asked: the person is waiting for an answer. */
	async receive({ asked = false } = {}) {
		if (this.stopped || !this.state) return;
		if (this.receiving) {
			if (asked) await this.receiving;
			return;
		}
		// Before anything was sent, nothing can come back, so there is no reason to look in someone's cloud drive.
		if (!this.state.tested && !Object.keys(this.state.sent).length) {
			if (asked) this.popup("Nothing has been sent to your Kindle yet.");
			return;
		}
		this._filed = 0;
		this.receiving = this._receive();
		this._changed();
		try {
			let failed = await this.receiving;
			if (asked && !failed && !this._filed) this.popup("No new annotated copies.");
			if (asked && failed) this.popup("Something went wrong. See Settings > KindleBridge.");
		}
		catch (e) {
			Zotero.logError(e);
			this.notify(`Could not look for annotated copies: ${e.message}`);
		}
		finally {
			this.receiving = null;
			this._changed();
		}
	},

	async _receive() {
		let folders = await this.exportFolders(), state = this.state, failed = 0, files = new Map();
		for (let folder of folders) {
			try {
				for (let f of await this._pdfsIn(folder)) files.set(f.path, f);
			}
			catch (e) {
				failed++;
				Zotero.logError(e);
				this.notify(`Could not look in ${PathUtils.filename(folder)}. Allow Zotero to use your cloud drive`
					+ (Zotero.isMac ? " in System Settings > Privacy & Security > Files and Folders." : "."));
			}
		}
		for (let file of [...files.values()].sort((a, b) => a.time - b.time)) {
			if (this.stopped) break;
			let { path } = file, label = PathUtils.filename(path);
			try {
				let stamp = `${file.size}-${Math.floor(file.time / 1000)}`, seen = state.seen[path];
				let count = Object.keys(state.sent).length;
				if (seen && seen.stamp == stamp && (seen.key || seen.of == count)) continue;
				if (!await this._settled(file)) {
					this.say(`Still arriving: ${label}`);
					continue;
				}
				let key = await this.match(path);
				if (!key && label.startsWith(TEST_NAME)) {
					this.notify("The test page came back from your Kindle. Both directions work.");
				}
				else if (!key) this.say(`Not a paper I sent, left alone: ${label}`);
				else await this._file(key, file, label);
				state.seen[path] = { stamp, key, of: count };
				await this.save();
			}
			catch (e) {
				if (!await IOUtils.exists(path)) continue;        // moved or deleted while we were looking
				failed++;
				Zotero.logError(e);
				this.notify(`Could not file ${label}: ${e.message}`);
			}
		}
		// Also for copies that came back before KindleBridge made notes, or when Zotero was closed in between.
		for (let [key, entry] of Object.entries(state.sent)) {
			if (this.stopped) break;
			if (!entry.back || entry.notedFor == entry.back.md5 || this._noNote.has(entry.back.md5)) continue;
			try {
				let count = await this._noteHighlights(key);
				if (count) this.say(`${count} ${count == 1 ? "highlight" : "highlights"} added to a note: ${entry.name}`);
				entry.notedFor = entry.back.md5;
				await this.save();
			}
			catch (e) {
				failed++;
				this._noNote.add(entry.back.md5);        // tried again when Zotero starts the next time
				Zotero.logError(e);
				this.notify(`Could not make a note of the highlights in ${entry.name}: ${e.message}`);
			}
		}
		return failed;
	},

	async _file(key, { path, time }, label) {
		let entry = this.state.sent[key], sha = await IOUtils.computeHexDigest(path, "sha256");
		if (await this._originalHash(key) == sha) {
			this.say(`Same as the original, no marks, left alone: ${label}`);
		}
		else if ((entry.export_time || 0) * 1000 > time) {
			this.say(`Older than the copy already in Zotero, skipped: ${label}`);
		}
		else if (entry.sha != sha) {
			// Work with a copy, because the cloud app may replace the file at any moment.
			let copy = PathUtils.join(PathUtils.tempDir, `kindlebridge-${Zotero.Utilities.randomString(8)}.pdf`);
			try {
				await IOUtils.copy(path, copy);
				if (await IOUtils.computeHexDigest(copy, "sha256") != sha) throw new Problem("it changed while it was being copied");
				let what = await this._attach(key, copy, sha);
				Object.assign(entry, { sha, returned: Date.now(), export_time: time / 1000 });
				await this.save();
				this._filed++;
				this.notify(`Annotated copy ${what} in Zotero: ${entry.name}`);
			}
			finally {
				await IOUtils.remove(copy, { ignoreAbsent: true });
			}
		}
	},

	/** Put the export next to the original. A newer export replaces the older one. */
	async _attach(key, path, sha) {
		let library = Zotero.Libraries.userLibraryID, entry = this.state.sent[key];
		let original = await Zotero.Items.getByLibraryAndKeyAsync(library, key);
		if (!original || original.deleted || original.parentItem?.deleted) throw new Problem("the paper is no longer in Zotero");
		let md5 = await Zotero.Utilities.Internal.md5Async(path);
		let there = entry.back && await Zotero.Items.getByLibraryAndKeyAsync(library, entry.back.key);
		let old = there && !there.deleted && await there.getFilePathAsync();
		// If someone changed the earlier copy in Zotero, keep it and add a new one.
		if (old && await Zotero.Utilities.Internal.md5Async(old) == entry.back.md5) {
			await IOUtils.copy(path, old);
			there.attachmentSyncState = "to_upload";
			there.attachmentLastProcessedModificationTime = 0;       // so that Zotero reads the new highlights
			await there.saveTx();
			await Zotero.Notifier.trigger("modify", "item", [there.id]);
			entry.back.md5 = md5;
			return "updated";
		}
		let made = await Zotero.Attachments.importFromFile({
			file: path, title: TITLE, contentType: "application/pdf",
			fileBaseName: Zotero.File.getValidFileName(`${TITLE} (${entry.name.replace(/ zk\w{8}\.pdf$/, "")})`),
			...original.parentItemID ? { parentItemID: original.parentItemID }
				: { libraryID: library, collections: original.getCollections() }
		});
		entry.back = { key: made.key, md5 };
		await this.save();
		made.addTag(BACK_TAG);
		await made.saveTx();
		return "added";
	},

	// ---- highlights -----------------------------------------------------------------------

	_noNote: new Set(),

	/**
	 * Put the highlighted text in a note under the paper. Returns how many highlights are new.
	 *
	 * The Kindle stores highlights as ordinary PDF annotations, without an ID or a date, so Zotero can read them,
	 * and a highlight is recognised by its place on the page.
	 */
	async _noteHighlights(key) {
		let library = Zotero.Libraries.userLibraryID, entry = this.state.sent[key];
		let copy = await Zotero.Items.getByLibraryAndKeyAsync(library, entry.back.key);
		if (!copy || copy.deleted || copy.parentItem?.deleted || !await copy.getFilePathAsync()) return 0;
		await this._timeout(120000, Zotero.PDFWorker.import(copy.id, true), "Zotero could not read the highlights in time");
		await Zotero.Items.loadDataTypes([copy, ...copy.parentItem ? [copy.parentItem] : []]);
		let marks = copy.getAnnotations().filter(a => a.annotationIsExternal
			&& (["highlight", "underline"].includes(a.annotationType) ? a.annotationText : a.annotationComment));
		await Zotero.Items.loadDataTypes(marks);
		marks.sort((a, b) => a.annotationSortIndex < b.annotationSortIndex ? -1 : 1);
		let known = new Set(entry.noted), fresh = marks.filter(a => !known.has(this._placeOf(a)));
		if (!fresh.length) return 0;

		let note = entry.note && await Zotero.Items.getByLibraryAndKeyAsync(library, entry.note.key);
		if (note?.deleted) note = null;
		if (!note) {
			note = new Zotero.Item("note");
			note.libraryID = library;
			if (copy.parentItemID) note.parentID = copy.parentItemID;
			else note.setCollections(copy.getCollections());
			note.setNote(await this._noteHTML(fresh, true));
		}
		else if (this._noteHash(note) == entry.note.md5) {
			note.setNote(await this._noteHTML(marks, true));                  // nobody wrote in it: all in page order
		}
		else note.setNote(this._joinNotes(note.getNote(), await this._noteHTML(fresh, false)));
		await note.saveTx();
		entry.note = { key: note.key, md5: this._noteHash(note) };
		entry.noted = [...known, ...fresh.map(a => this._placeOf(a))];
		return fresh.length;
	},

	/** Zotero's editor changes the space between paragraphs when someone only looks at a note. */
	_noteHash(note) {
		return Zotero.Utilities.Internal.md5(note.getNote().replace(/>\s+</g, "><"));
	},

	_placeOf(annotation) {
		let { pageIndex, rects = [] } = JSON.parse(annotation.annotationPosition);
		return [pageIndex, ...rects.flat().map(n => Math.round(n)), annotation.annotationComment || ""].join(" ").trim();
	},

	/** The same as Zotero's own Add Note from Annotations: text, page number, and a link to the page. */
	async _noteHTML(annotations, withTitle) {
		let html = (await Zotero.EditorInstance.createNoteFromAnnotations(annotations, { noSave: true, noHeader: true })).getNote();
		return withTitle ? html.replace(/^<div[^>]*>/, start => `${start}<h1>Kindle highlights</h1>\n`) : html;
	},

	/** Add to the end of a note that someone wrote in, and change nothing else. */
	_joinNotes(old, more) {
		let parse = html => new DOMParser().parseFromString(html, "text/html").body;
		let a = parse(old), b = parse(more).firstElementChild;
		let box = a.children.length == 1 && a.firstElementChild.localName == "div" ? a.firstElementChild : a;
		if (box != a) {
			let read = x => JSON.parse(decodeURIComponent(x.getAttribute("data-citation-items") || "%5B%5D"));
			let cited = read(box), has = new Set(cited.flatMap(c => c.uris));
			cited.push(...read(b).filter(c => !c.uris.some(u => has.has(u))));
			box.setAttribute("data-citation-items", encodeURIComponent(JSON.stringify(cited)));
			let version = x => Number(x.getAttribute("data-schema-version")) || 0;
			box.setAttribute("data-schema-version", Math.max(version(box), version(b)));
		}
		box.append(...b.childNodes);
		return a.innerHTML;
	}
});
