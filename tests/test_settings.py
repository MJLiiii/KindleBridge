"""The settings page, the menus, and switching the plugin off and on."""

import json
import os

from base import ZoteroTest
from harness import MAIL_TLS, js, smtp

PANE = """let win=Services.wm.getMostRecentWindow("zotero:pref"); if(!win){ win=Zotero.Utilities.Internal.openPreferences("kindlebridge-pane"); for(let i=0;i<60&&!win?.document?.getElementById?.("ks-status")?.textContent;i++) await Zotero.Promise.delay(100);} let d=win.document,$=x=>d.getElementById("ks-"+x); let ty=(i,v)=>{let e=$(i); e.focus(); e.value=v; e.dispatchEvent(new win.Event("input",{bubbles:true})); e.dispatchEvent(new win.Event("change",{bubbles:true}));}; let wait=async f=>{for(let i=0;i<100&&!f();i++) await Zotero.Promise.delay(100); return f()};"""


MANIFEST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "addon", "manifest.json")


class SettingsTest(ZoteroTest):
    def test_a_first_use(self):
        js("for (let name of ['password', 'smtpUser', 'kindleEmail', 'smtpHost']) K.pref(name, ''); K.pref('smtpPort', 465)")
        self.assertEqual(js(PANE + "return $('status').textContent"), "To start, add your email address.")
        self.assertTrue(js(PANE + "return $('host').parentNode.hidden"))
        js(PANE + "ty('user','me@example.com'); await Zotero.Promise.delay(200)")
        self.assertFalse(js(PANE + "return $('host').parentNode.hidden"))
        js(
            PANE
            + "ty('kindle','me@kindle.example'); ty('host','localhost'); ty('port',''+p); $('password').value='secretpass'; await Zotero.Promise.delay(200)",
            p=MAIL_TLS,
        )
        self.assertEqual(
            js("return ['smtpUser', 'kindleEmail', 'smtpHost', 'smtpPort'].map(n => K.pref(n))"),
            ["me@example.com", "me@kindle.example", "localhost", MAIL_TLS],
        )
        press = "$('test').click(); await Zotero.Promise.delay(200); await wait(()=>/^(?!One)./.test($('test-result').textContent)); return $('test-result').textContent"
        self.assertIn("Sent.", js(PANE + press))
        self.assertEqual(self.names(), ["KindleBridge test page.pdf"])
        self.assertNotIn("secretpass", js("return K.pref('password')"))
        self.assertEqual(js(PANE + "return [$('password').value, $('password').placeholder, $('status').hidden]"), ["", "Saved", True])
        smtp(password="no")
        self.assertIn("our mail service refused the password", js(PANE + press))
        smtp(password="secretpass")
        self.send(self.paper())
        self.assertIn("Sent: Muller", js(PANE + "return $('log').textContent"))
        js(PANE + "$('check').click(); await wait(() => K.popups.at(-1) == 'No new annotated copies.')")
        self.assertEqual(self.popup(), "No new annotated copies.")

    def test_b_menus_and_uninstall(self):
        w = "let w=Zotero.getMainWindow(),d=w.document; let open=async m=>{m.dispatchEvent(new w.Event('popupshowing',{bubbles:true})); await Zotero.Promise.delay(300)};"
        x = self.paper()
        t = js(
            w
            + "let m=d.getElementById('menu_ToolsPopup'); await open(m); let sub=[...m.querySelectorAll('menu')].find(e=>e.getAttribute('label')=='KindleBridge'); await open(sub.menupopup); return [...sub.menupopup.children].map(e=>e.getAttribute('label'))"
        )
        self.assertEqual(t, ["Get Annotated Copies", "KindleBridge Settings…"])
        c = js(
            w
            + "await w.ZoteroPane.selectItem(id); let m=d.getElementById('zotero-itemmenu'); await w.ZoteroPane.buildItemContextMenu(); await open(m); return [...m.children].filter(e=>/Kindle/.test(e.getAttribute('label'))).map(e=>[e.getAttribute('label'),e.hidden])",
            id=x["id"],
        )
        self.assertEqual(c, [["Send to Kindle", False]])
        r = js(
            "let {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs'); let a=await AddonManager.getAddonByID('kindlebridge@mjliiii.github.io'); await a.disable(); await Zotero.Promise.delay(800); let off=[!!Zotero.KindleBridge,Zotero.PreferencePanes.pluginPanes.length]; await a.enable(); await Zotero.Promise.delay(1500); return [off,!!Zotero.KindleBridge?.state,a.isActive,a.version]"
        )
        self.assertEqual(r, [[False, 0], True, True, json.load(open(MANIFEST))["version"]])
