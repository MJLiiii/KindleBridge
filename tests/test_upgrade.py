"""Updating from version 0.9, which sent papers by tag, and restarting."""

import json
import os

from base import ZoteroTest
from harness import DRIVE, RUN, annotate, js, start, stop

OLD_PREFS = {"enabled": True, "tag": "kindle", "automatic": True, "waitSeconds": 1, "dailyLimit": 5}


class UpgradeTest(ZoteroTest):
    def test_from_0_9(self):
        x = self.paper(tag="kindle-sent")
        waiting = self.paper("Still tagged", 2, tag="kindle")
        js("for (let name in old) K.pref(name, old[name])", old=OLD_PREFS)
        stop()
        name = f"Old name zk{x['k']}.pdf"
        with open(RUN + "/data/kindlebridge.json", "w") as f:
            entry = {"name": name, "when": 1.7e12, "parent": x["p"], "state": "emailed", "settled": True, "about": {}}
            json.dump(
                {"sent": {x["k"]: entry}, "seen": {}, "failed": {}, "noPDF": {}, "skipped": {}, "approved": {}, "log": [[1.7e12, "old"]]}, f
            )
        annotate(x["path"], DRIVE + "/Kindle/" + name)
        start(fresh=False)

        used = js("return names.filter(n => Services.prefs.prefHasUserValue('extensions.zotero.kindlebridge.' + n))", names=list(OLD_PREFS))
        self.assertEqual((used, js("return K.missing()")), ([], ""))
        js("Zotero.isMac = true; await K.receive()")
        self.assertEqual((self.names(), len(self.kids(x["p"]))), ([], 1))
        self.assertEqual(self.tags(waiting), ["kindle"])
        self.assertEqual(self.log().count("old"), 1)
        self.assertTrue(os.path.exists(x["path"]))
