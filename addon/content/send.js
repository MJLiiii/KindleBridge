/* From Zotero to the Kindle. */

KindleBridge.extend({
	_timeout(ms, promise, text) {
		let timer;
		return Promise.race([promise, new Promise((_, no) => {
			timer = setTimeout(() => no(new Problem(text)), ms);
		})]).finally(() => clearTimeout(timer));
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

	/** Try a paper that failed again after 10 minutes, then 20, 40 and so on, up to a day. */
	_failedAgain(key, why) {
		// A paper that is waiting for something keeps its tag and is tried again.
		let times = (this.state.failed[key]?.times || 0) + 1;
		this.state.failed[key] = { times, why, until: Date.now() + Math.min(86400, 300 * 2 ** Math.min(times, 12)) * 1000 };
	},

	_accountID() {
		let a = this.account();
		return [a.user, a.host, a.port, this.pref("kindleEmail"), this.pref("password")].join("|");
	},

	sentToday() {
		let today = new Date().toDateString();
		return Object.values(this.state.sent).filter(e => e.state == "emailed" && new Date(e.when).toDateString() == today).length;
	},

	async _send({ asked, many, only }) {
		let state = this.state, papers;
		if (only) papers = only;
		else {
			let tagged = await this.tagged(), keys = new Set(tagged.map(a => a.key));
			// The tag comes off after sending, so a tag on a sent or failed paper means: send it again.
			tagged = tagged.filter(a => !state.sent[a.key] || state.sent[a.key].settled);
			for (let a of tagged) {
				if (state.failed[a.key]?.final) delete state.failed[a.key];
			}
			let added = (await this.added()).filter(a => !keys.has(a.key)
				&& !state.sent[a.key] && !state.skipped[a.key] && !state.failed[a.key]?.final);
			papers = [...tagged, ...added];
			this.waiting = papers.length > HOLD ? papers.length : 0;
			if (this.waiting && !many) {
				this.notify(`${papers.length} papers are waiting. To send them all, open Settings > KindleBridge.`);
				return 0;
			}
			for (let key in state.failed) {          // no longer wanted, or gone
				if (papers.some(a => a.key == key)) continue;
				let att = state.failed[key].final && await Zotero.Items.getByLibraryAndKeyAsync(Zotero.Libraries.userLibraryID, key);
				if (att) await this._withData([att.id]);
				if (!att || ![att, att.parentItem].some(i => i && !i.deleted && i.hasTag(this._resultTag("failed")))) delete state.failed[key];
			}
			papers = papers.filter((att) => {
				let age = Date.now() - Zotero.Date.sqlToDate(att.dateAdded, true).getTime();
				if (age >= this.pref("waitSeconds") * 1000) return true;
				// Zotero may still be looking up the details of a paper that was only just added.
				this._soon(Math.max(5000, this.pref("waitSeconds") * 1000 - age + 1000));
				return false;
			});
		}
		if (!papers.length) return 0;
		let missing = this.missing();
		if (missing) {
			this.notify(`${papers.length} waiting. Please add ${missing} in Settings > KindleBridge.`);
			return 1;
		}
		if (!asked && state.mail?.until > Date.now() && state.mail.account == this._accountID()) return 0;
		let account;
		try {
			account = await this.fullAccount();
		}
		catch (e) {
			Zotero.logError(e);
			this.notify("Zotero can't read the saved app password. Please save it again in Settings > KindleBridge.");
			return 1;
		}
		let failed = 0, before = only ? [] : await this._sentBefore();
		if (!only) this._twins = [];
		for (let att of papers) {
			if (this.stopped) break;
			if (!only && !state.approved[att.key] && !state.sent[att.key]) {
				let twin = this._twin(att, before);
				if (twin) {
					this._twins.push({ att, twin });
					continue;
				}
			}
			if (!asked && state.failed[att.key]?.until > Date.now()) continue;
			if (this.sentToday() >= this.pref("dailyLimit")) {
				this.notify(`${this.pref("dailyLimit")} papers were sent today. The rest goes tomorrow, so that your mail service doesn't block you.`);
				break;
			}
			let name = this.kindleName(att);
			this.progress = `Sending ${name}`;
			this._changed();
			try {
				await this._sendOne(att, name, account);
				before.push({ key: att.key, entry: state.sent[att.key], about: this._about(att), parent: att.parentItemKey });
			}
			catch (e) {
				failed++;
				let kind = e instanceof KindleBridgeMail.MailError ? e.kind : "paper";
				if (kind == "paper") {               // one bad paper must not hold up the others
					Zotero.logError(e);
					if (e.wait) {
						this._failedAgain(att.key, e.message);
						await this.save();
						this.notify(`Could not send ${name} yet: ${e.message}`);
						continue;
					}
					state.failed[att.key] = { final: true, why: e.message };
					await this.save();
					await this._mark(att, "failed");
					let text = `Could not send ${name}: ${e.message}. ${this._howAgain()}`;
					this.say(text);
					this.popup(text);
					continue;
				}
				// Asking again and again with a refused password can get a mail account locked.
				state.mail = {
					until: Date.now() + (kind == "network" ? 0 : 3600000), account: this._accountID(),
					since: state.mail?.since || Date.now(), why: e.message
				};
				await this.save();
				if (e.unsure) {
					state.sent[att.key].told = true;
					await this._settle(att.key);
					await this.save();
					this.notify(`${name} may not have arrived: ${e.message}. Check the Kindle. ${this._howAgain()}`);
				}
				else {
					// Being offline for a while is normal, so only the log hears about it at first.
					let quiet = !asked && kind == "network" && Date.now() - state.mail.since < 3600000;
					this.notify(`Could not send ${name}: ${e.message}`, { quiet });
				}
				break;
			}
			finally {
				this.progress = "";
			}
		}
		if (!only) this.waiting = 0;
		return failed;
	},

	async _sendOne(att, name, account) {
		let state = this.state, key = att.key, before = state.sent[key];
		let path = await att.getFilePathAsync();
		if (!path) throw new Problem("the PDF is not on this computer yet", true);
		let why = await this.unusable(att, path);
		if (why) throw new Problem(why);
		let bytes = await IOUtils.read(path);
		let record = {
			...before, name, when: Date.now(), parent: att.parentItemKey || null,
			original: await IOUtils.computeHexDigest(path, "sha256")
		};
		delete record.told;
		delete record.settled;
		if (bytes.length > this.pref("emailLimitMB") * 1e6) {
			let folder = (await this.driveRoots())[0];
			if (!folder) throw new Problem("it is too big to email, and there is no cloud drive on this computer", true);
			let inbox = PathUtils.join(folder, "Kindle Inbox");
			await IOUtils.makeDirectory(inbox, { ignoreExisting: true });
			await IOUtils.copy(path, PathUtils.join(inbox, name));
			state.sent[key] = { ...record, state: "in Drive, tap Import on the Kindle" };
			this.notify(`Too big to email, so tap Import on the Kindle: ${name}`);
		}
		else {
			try {
				await KindleBridgeMail.send(account, {
					to: this.pref("kindleEmail").trim(), name, bytes,
					aboutToFinish: async () => {
						// From here on we can't know whether it arrives if the connection breaks,
						// so remember the attempt and never send twice without being asked.
						state.sent[key] = { ...record, state: UNSURE };
						await this.save();
					}
				});
			}
			catch (e) {
				if (!e.unsure) {
					if (before) state.sent[key] = before;
					else delete state.sent[key];
				}
				throw e;
			}
			state.sent[key] = { ...record, state: "emailed" };
			this.say(`Sent: ${name}`);
		}
		delete state.failed[key];
		delete state.approved[key];
		delete state.skipped[key];
		delete state.mail;
		this._done = (this._done || 0) + 1;
		await this.save();
		try {
			await this._settle(key);
			await this.save();
		}
		catch (e) {
			Zotero.logError(e);                  // it was sent, so this must not count as a failure
		}
	},

	/** Right-click > Send to Kindle. */
	async sendItems(items) {
		let papers = new Map();
		for (let item of await this._withData(items.map(i => i.id))) {
			let att = this.canSend(item) && this.firstPDF(item);
			if (att) papers.set(att.key, att);
		}
		papers = [...papers.values()];
		let again = papers.filter(a => this.state.sent[a.key]);
		if (again.length && !Services.prompt.confirm(Zotero.getMainWindow(), "KindleBridge",
			again.length == 1 ? `"${this.state.sent[again[0].key].name}" was sent before. Send it again?`
				: `${again.length} of these papers were sent before. Send them again?`)) {
			papers = papers.filter(a => !again.includes(a));
		}
		let before = await this._sentBefore(), twins = [];
		for (let att of papers) {
			let twin = !again.includes(att) && this._twin(att, before);
			if (twin) twins.push({ att, twin });
			else before.push({ key: att.key, entry: { when: Date.now() }, about: this._about(att), parent: att.parentItemKey });
		}
		if (twins.length && !this._ask(this._twinQuestion(twins))) papers = papers.filter(a => !twins.some(t => t.att == a));
		if (!papers.length) return;
		let failed = await this.sync({ asked: true, only: papers });
		if (failed === 0) this.popup(papers.length == 1 ? "Sent to your Kindle." : `${papers.length} papers sent to your Kindle.`);
	},

	async sendTest() {
		let missing = this.missing();
		if (missing) throw new Problem(`Please add ${missing} first.`);
		await KindleBridgeMail.send(await this.fullAccount(), {
			to: this.pref("kindleEmail").trim(), name: TEST_NAME + ".pdf", bytes: this._testPage()
		});
		this.say("Test page sent.");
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
