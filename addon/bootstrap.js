/* KindleBridge for Zotero */
var KindleBridge, KindleBridgeMail;
const PLUGIN_ID = "kindlebridge@mjliiii.github.io";
const FTL = "kindlebridge.ftl";

function install() {}
function uninstall() {}

async function startup({ rootURI }, reason) {
	await Zotero.initializationPromise;
	for (let file of ["mail.js", "core.js", "papers.js", "send.js", "receive.js", "legacy.js"]) {
		Services.scriptloader.loadSubScriptWithOptions(rootURI + "content/" + file, {
			target: globalThis, ignoreCache: true, allowUnsafeURL: true
		});
	}
	Zotero.KindleBridge = KindleBridge;
	KindleBridge.paneID = await Zotero.PreferencePanes.register({
		pluginID: PLUGIN_ID,
		id: "kindlebridge-pane",
		label: "KindleBridge",
		image: rootURI + "content/icon.svg",
		src: rootURI + "content/prefs.xhtml",
		scripts: [rootURI + "content/prefs.js"],
		stylesheets: [rootURI + "content/prefs.css"]
	});
	for (let window of Zotero.getMainWindows()) {
		onMainWindowLoad({ window });
	}
	Zotero.MenuManager.registerMenu({
		menuID: "kindlebridge-tools",
		pluginID: PLUGIN_ID,
		target: "main/menubar/tools",
		menus: [{
			menuType: "submenu",
			l10nID: "kindlebridge-menu",
			menus: [
				{ menuType: "menuitem", l10nID: "kindlebridge-now", onCommand: () => KindleBridge.syncNow() },
				{ menuType: "menuitem", l10nID: "kindlebridge-settings", onCommand: () => KindleBridge.openSettings() }
			]
		}]
	});
	Zotero.MenuManager.registerMenu({
		menuID: "kindlebridge-item",
		pluginID: PLUGIN_ID,
		target: "main/library/item",
		menus: [{
			menuType: "menuitem",
			l10nID: "kindlebridge-send",
			icon: rootURI + "content/icon.svg",
			onShowing: (event, context) => context.setVisible(!!context.items?.some(i => KindleBridge.canSend(i))),
			onCommand: (event, context) => KindleBridge.sendItems(context.items)
		}]
	});
	KindleBridge.start(reason == ADDON_INSTALL);
}

function onMainWindowLoad({ window }) {
	window.MozXULElement.insertFTLIfNeeded(FTL);
}

function onMainWindowUnload({ window }) {
	window.document.querySelector(`[href="${FTL}"]`)?.remove();
}

function shutdown(data, reason) {
	KindleBridge?.stop();
	if (reason == APP_SHUTDOWN) return;
	for (let window of Zotero.getMainWindows()) {
		onMainWindowUnload({ window });
	}
	delete Zotero.KindleBridge;
}
