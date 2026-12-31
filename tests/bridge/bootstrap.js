/* Only for tests: runs JavaScript that is posted to /test/eval inside Zotero. Never install this in a real profile. */
var scope = new Cu.Sandbox(Services.scriptSecurityManager.getSystemPrincipal(), {
	freezeBuiltins: false,
	wantGlobalProperties: ["TextEncoder", "TextDecoder", "crypto", "fetch", "atob", "btoa", "ChromeUtils"]
});
Object.assign(scope, { Zotero, IOUtils, PathUtils, Services, setTimeout, clearTimeout });

function install() {}
function uninstall() {}

async function startup() {
	await Zotero.initializationPromise;
	let endpoint = Zotero.Server.Endpoints["/test/eval"] = function () {};
	endpoint.prototype = {
		supportedMethods: ["POST"],
		supportedDataTypes: ["text/plain"],
		permitBookmarklet: false,
		init: async (request) => {
			let answer;
			try {
				answer = { ok: await Cu.evalInSandbox(`(async function () {${request.data}\n})`, scope)() ?? null };
			}
			catch (e) {
				answer = { err: String(e), stack: e?.stack };
			}
			return [200, "application/json", JSON.stringify(answer)];
		}
	};
}

function shutdown() {
	delete Zotero.Server.Endpoints["/test/eval"];
}
