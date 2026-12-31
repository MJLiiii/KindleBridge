/* A small mail client: one message with one PDF, over a verified TLS connection. */

var MailError = class MailError extends Error {
	/**
	 * kind: "account" (sign-in or address refused), "service" (the service refuses for now),
	 * "paper" (this message was refused), "network" (no connection)
	 * unsure: true if the message may have arrived all the same
	 */
	constructor(kind, message, unsure = false) {
		super(message);
		this.name = "MailError";
		this.kind = kind;
		this.unsure = unsure;
	}
};

KindleBridgeMail = {
	MailError,
	timeout: 60000,
	tlsPorts: [465],        // encrypted from the first byte; the others must offer STARTTLS

	/** Settings for well-known services, so that most people only type an address. */
	services: {
		"gmail.com": ["smtp.gmail.com", 465], "googlemail.com": ["smtp.gmail.com", 465],
		"icloud.com": ["smtp.mail.me.com", 587], "me.com": ["smtp.mail.me.com", 587],
		"mac.com": ["smtp.mail.me.com", 587], "fastmail.com": ["smtp.fastmail.com", 465],
		"yahoo.com": ["smtp.mail.yahoo.com", 465]
	},

	_encodeWord(text) {
		if (/^[\x20-\x7e]*$/.test(text)) return `"${text.replace(/["\\]/g, "\\$&")}"`;
		// Encoded words must stay short and must not cut a character in half.
		let words = [], part = "";
		for (let ch of text) {
			if (new TextEncoder().encode(part + ch).length > 42) {
				words.push(part);
				part = "";
			}
			part += ch;
		}
		words.push(part);
		return '"' + words.map(w => `=?UTF-8?B?${new TextEncoder().encode(w).toBase64()}?=`).join("\r\n ") + '"';
	},

	head({ from, to, name, boundary }) {
		let file = this._encodeWord(name);
		let id = Zotero.Utilities.randomString(24);
		return [
			`From: <${from}>`, `To: <${to}>`, "Subject: Paper",
			`Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
			`Message-ID: <${id}@${from.split("@").pop()}>`,
			"MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
			`--${boundary}`, "Content-Type: text/plain; charset=utf-8", "", "Paper attached.", "",
			`--${boundary}`, `Content-Type: application/pdf;\r\n name=${file}`,
			"Content-Transfer-Encoding: base64",
			`Content-Disposition: attachment;\r\n filename=${file}`, "", ""
		].join("\r\n");
	},

	/** Sign in, run job(connection), and always hang up. */
	async _connect({ host, port, user, password }, job) {
		let c = new MailConnection(host, port, this.timeout);
		try {
			await c.open();
			await c.expect(220);
			let can = await c.hello();
			if (!c.secure) {
				if (!can.STARTTLS) throw new MailError("account", `${host} does not offer a secure connection`);
				await c.command("STARTTLS", 220);
				c.upgrade();
				can = await c.hello();
			}
			let b64 = text => new TextEncoder().encode(text).toBase64();
			try {
				if (/\bPLAIN\b/.test(can.AUTH || "PLAIN")) {
					await c.command("AUTH PLAIN " + b64(`\0${user}\0${password}`), 235);
				}
				else {
					await c.command("AUTH LOGIN", 334);
					await c.command(b64(user), 334);
					await c.command(b64(password), 235);
				}
			}
			catch (e) {
				if (e.code >= 500) {
					throw new MailError("account", "your mail service refused the password. Make a new app password and save it in Settings > KindleBridge");
				}
				throw e;
			}
			return await job(c, can);
		}
		catch (e) {
			if (e instanceof MailError) throw e;
			if (e.code) throw new MailError("service", `your mail service said: ${e.message}`);
			throw e;
		}
		finally {
			c.close();
		}
	},

	async check(account) {
		await this._connect(account, async () => {});
	},

	/**
	 * bytes: Uint8Array of the PDF. aboutToFinish runs just before the message is complete:
	 * from then on it may arrive even if the connection breaks.
	 */
	async send(account, { to, name, bytes, aboutToFinish = async () => {} }) {
		let boundary = "kindlebridge-" + Zotero.Utilities.randomString(20);
		let head = new TextEncoder().encode(this.head({ from: account.user, to, name, boundary }));
		let size = head.length + Math.ceil(bytes.length / 57) * 78 + 100;
		await this._connect(account, async (c, can) => {
			if (Number(can.SIZE) && size > Number(can.SIZE)) {
				throw new MailError("paper", "the PDF is too big for your mail service");
			}
			try {
				await c.command(`MAIL FROM:<${account.user}>`, 250);
				await c.command(`RCPT TO:<${to}>`, 250);
			}
			catch (e) {
				if (e.code >= 500) throw new MailError("account", `your mail service refused one of the addresses (${e.message})`);
				throw e;
			}
			await c.command("DATA", 354);
			await c.write(head);
			const STEP = 57 * 4096;
			for (let i = 0; i < bytes.length; i += STEP) {
				let text = bytes.subarray(i, i + STEP).toBase64().replace(/.{76}/g, "$&\r\n");
				await c.write(new TextEncoder().encode(text.endsWith("\r\n") ? text : text + "\r\n"));
			}
			await c.write(new TextEncoder().encode(`--${boundary}--\r\n`));
			await c.flush();
			await aboutToFinish();
			try {
				await c.command(".", 250, this.timeout * 5);
			}
			catch (e) {
				if (e instanceof MailError) {
					e.unsure = e.kind == "network";
					throw e;
				}
				if ([552, 554].includes(e.code)) {
					throw new MailError("paper", `your mail service refused this paper: ${e.message}`);
				}
				throw e;
			}
		});
	}
};

var MailConnection = class MailConnection {
	constructor(host, port, timeout) {
		Object.assign(this, { host, port, timeout, secure: KindleBridgeMail.tlsPorts.includes(port), text: "", waiting: null, error: null });
	}

	open() {
		// Zotero's own global has sockets even when no window is open.
		let Socket = Cu.getGlobalForObject(Zotero).TCPSocket;
		let socket = this.socket = new Socket(this.host, this.port, {
			binaryType: "arraybuffer", useSecureTransport: this.secure
		});
		let decoder = new TextDecoder();
		socket.ondata = (e) => {
			this.text += decoder.decode(new Uint8Array(e.data), { stream: true });
			this._wake();
		};
		socket.onerror = (e) => {
			this.error = e.name == "SecurityError"
				? new MailError("network", `the connection to ${this.host} is not safe, so nothing was sent`)
				: new MailError("network", `no connection to your mail service (${this.host}). It will be tried again`);
			this._wake();
		};
		socket.onclose = () => {
			this.error ||= new MailError("network", "your mail service closed the connection. It will be tried again");
			this._wake();
		};
		socket.onopen = socket.ondrain = () => this._wake();
		return this._until(() => socket.readyState == "open", this.timeout);
	}

	_wake() {
		this.waiting?.();
	}

	/** Wait for a condition, an error or a timeout. */
	async _until(ready, timeout) {
		let end = Date.now() + timeout;
		for (;;) {
			let value = ready();
			if (value) return value;
			if (this.error) throw this.error;
			let left = end - Date.now();
			if (left <= 0) {
				throw this.error = new MailError("network", "your mail service did not answer in time. It will be tried again");
			}
			await new Promise((resolve) => {
				let timer = setTimeout(resolve, Math.min(left, 100));   // small sends end without an event
				this.waiting = () => {
					clearTimeout(timer);
					resolve();
				};
			});
			this.waiting = null;
		}
	}

	async expect(code, timeout = this.timeout) {
		let reply = await this._until(() => {
			let m = this.text.match(/^(?:\d{3}-.*\r?\n)*\d{3}(?: .*)?\r?\n/);
			if (m) this.text = this.text.slice(m[0].length);
			return m && m[0];
		}, timeout);
		let got = Number(reply.slice(0, 3));
		if (got != code) {
			let e = new Error(reply.replace(/^\d{3}[- ]/gm, "").replace(/\s+/g, " ").trim().slice(0, 200) + ` (${got})`);
			e.code = got;
			throw e;
		}
		return reply;
	}

	async command(line, code, timeout) {
		await this.write(new TextEncoder().encode(line + "\r\n"));
		return this.expect(code, timeout);
	}

	async hello() {
		let reply = await this.command("EHLO localhost", 250);
		let can = {};
		for (let line of reply.split(/\r?\n/).slice(1)) {
			let [word, ...rest] = line.slice(4).split(" ");
			if (word) can[word.toUpperCase()] = rest.join(" ") || true;
		}
		return can;
	}

	upgrade() {
		this.text = "";              // nothing said before encryption may count afterwards
		this.socket.upgradeToSecure();
		this.secure = true;
	}

	async write(bytes) {
		if (this.error) throw this.error;
		this.socket.send(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		await this._until(() => this.socket.bufferedAmount < 1 << 20, this.timeout * 2);
	}

	flush() {
		return this._until(() => this.socket.bufferedAmount == 0, this.timeout * 5);
	}

	close() {
		try {
			if (!this.error) this.socket.send(new TextEncoder().encode("QUIT\r\n").buffer);
		}
		catch {}
		try {
			this.socket?.close();
		}
		catch {}
	}
};
