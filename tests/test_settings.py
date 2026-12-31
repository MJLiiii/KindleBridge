"""The settings page, the menus, and switching the plugin off and on."""

import json
import os

from base import ZoteroTest
from harness import MAIL_TLS, RUN, js, pdf, smtp

PANE = """let win=Services.wm.getMostRecentWindow("zotero:pref"); if(!win){ win=Zotero.Utilities.Internal.openPreferences("kindlebridge-pane"); for(let i=0;i<60&&!win?.document?.getElementById?.("ks-status")?.textContent;i++) await Zotero.Promise.delay(100);} let d=win.document,$=x=>d.getElementById("ks-"+x); let ty=(i,v)=>{let e=$(i); e.focus(); e.value=v; e.dispatchEvent(new win.Event("input",{bubbles:true})); e.dispatchEvent(new win.Event("change",{bubbles:true}));}; let wait=async f=>{for(let i=0;i<100&&!f();i++) await Zotero.Promise.delay(100); return f()};"""


MANIFEST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "addon", "manifest.json")


class SettingsTest(ZoteroTest):
    def test_a_first_use(self):
        js("for(let k of ['password','smtpUser','kindleEmail','smtpHost']) K.pref(k,''); K.pref('enabled',false); K.pref('smtpPort',465)")
        self.assertIn("add your email address", js(PANE + "return $('status').textContent"))
        self.assertTrue(js(PANE + "return $('host').parentNode.hidden"))
        js(PANE + "ty('user','me@example.com'); await Zotero.Promise.delay(200)")
        self.assertFalse(js(PANE + "return $('host').parentNode.hidden"))
        js(
            PANE
            + "ty('kindle','me@kindle.example'); ty('host','localhost'); ty('port',''+p); $('password').value='secretpass'; await Zotero.Promise.delay(200)",
            p=MAIL_TLS,
        )
        self.assertEqual(
            js("return [K.pref('smtpUser'),K.pref('kindleEmail'),K.pref('smtpHost'),K.pref('smtpPort')]"),
            ["me@example.com", "me@kindle.example", "localhost", MAIL_TLS],
        )
        r = js(
            PANE + "$('test').click(); await wait(()=>/^(?!One)./.test($('test-result').textContent)); return $('test-result').textContent"
        )
        self.assertIn("Sent.", r)
        self.assertEqual(self.names(), ["KindleBridge test page.pdf"])
        self.assertNotIn("secretpass", js("return K.pref('password')"))
        self.assertEqual(js(PANE + "return $('password').value+$('password').placeholder"), "Saved")
        smtp(password="no")
        self.assertIn(
            "our mail service refused the password",
            js(
                PANE
                + "$('test').click(); await Zotero.Promise.delay(200); await wait(()=>/^(?!One)./.test($('test-result').textContent)); return $('test-result').textContent"
            ),
        )
        smtp(password="secretpass")
        self.paper()
        js(PANE + "$('enabled').click(); await wait(()=>/1 paper sent/.test($('status').textContent))")
        self.assertEqual(len(self.names()), 2)
        self.assertIn("Sent:", js(PANE + "return $('log').textContent"))

    def test_b_many_button(self):
        js(
            PANE
            + "for(let i=0;i<21;i++){let it=new Zotero.Item('book'); it.setField('title','M'+i); it.addTag('kindle'); await it.saveTx(); await Zotero.Attachments.importFromFile({file:f,parentItemID:it.id});} await K.sync(); await wait(()=>!$('many').hidden); if($('many').textContent!='Send 21 Waiting Papers') throw Error($('many').textContent); $('many').click(); await wait(()=>$('many').hidden&&!K.running);",
            f=[pdf(RUN + "/m.pdf", 5), RUN + "/m.pdf"][1],
        )
        self.assertEqual(len(self.names()), 21)

    def test_c_take_over_button(self):
        h = self.script()
        json.dump({"sent": {}, "seen": {}}, open(h + "/state.json", "w"))
        js(
            "for(let k of ['password','smtpUser','kindleEmail','smtpHost']) K.pref(k,''); K.pref('enabled',false); Services.wm.getMostRecentWindow('zotero:pref')?.close(); await Zotero.Promise.delay(500)"
        )
        self.assertTrue(js(PANE + "await Zotero.Promise.delay(500); return !$('takeover').hidden"))
        r = js(
            PANE
            + "$('takeover-button').click(); await wait(()=>/^(?!One)./.test($('takeover-result').textContent)); return [$('takeover-result').textContent,$('user').value,$('enabled').checked]"
        )
        self.assertEqual(r, ["Done. The script is off, and its 0 sent papers are known here.", "me@example.com", True])

    def test_d_menus_and_uninstall(self):
        w = "let w=Zotero.getMainWindow(),d=w.document; let open=async m=>{m.dispatchEvent(new w.Event('popupshowing',{bubbles:true})); await Zotero.Promise.delay(300)};"
        x = self.paper(tag=None)
        t = js(
            w
            + "let m=d.getElementById('menu_ToolsPopup'); await open(m); return m.textContent+[...m.querySelectorAll('menuitem,menu')].map(e=>e.label+'|'+e.getAttribute('label')).join(';')"
        )
        self.assertIn("Kindle", t)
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
