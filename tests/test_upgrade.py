"""Moving from the plugin's earlier name, updating, and restarting. Nothing may be sent twice."""

import os
import time

import harness
from base import ZoteroTest
from harness import OLD_PLUGIN_ID, PLUGIN, js, mail_server, start, stop, update_to

OLD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "kindle-sync-2.0.0.xpi")
PLUGINS = """let {AddonManager} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    return (await AddonManager.getAddonsByTypes(["extension"])).map(a => a.id).filter(i => /kindle/.test(i));"""


class UpgradeTest(ZoteroTest):
    @classmethod
    def setUpClass(cls):
        start(OLD, OLD_PLUGIN_ID)
        cls.mail = mail_server()

    def test_from_kindle_sync(self):
        first = self.paper()
        self.sync()
        self.assertEqual((len(self.names()), self.tags(first)), (1, ["kindle"]))  # the old version left the tag on
        js("K.pref('dailyLimit', 123)")

        update_to(PLUGIN)
        self.assertEqual(js(PLUGINS), [harness.PLUGIN_ID])
        self.assertEqual(
            js("return [!!Zotero.KindleSync, K.pref('dailyLimit'), K.pref('kindleEmail'), K.missing()]"),
            [False, 123, "me@kindle.example", ""],
        )
        self.assertEqual(
            js(
                "return Services.prefs.getBranch('extensions.zotero.kindlesync.').getChildList('').filter(n => Services.prefs.prefHasUserValue('extensions.zotero.kindlesync.' + n))"
            ),
            [],
        )
        self.sync()
        self.sync()
        self.assertEqual((len(self.names()), self.tags(first)), (1, ["kindle-sent"]))

        self.paper("Second paper", 2)
        time.sleep(11)  # it starts by itself
        self.assertEqual(len(self.names()), 2)
        self.tag(first)
        time.sleep(11)
        self.assertEqual(len(self.names()), 3)

        stop()
        start(fresh=False)
        self.sync()
        self.assertEqual((len(self.names()), js("return K.pref('dailyLimit')")), (3, 123))
