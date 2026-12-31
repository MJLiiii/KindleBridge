"""A test case with an empty library, and helpers to fill it."""

import json
import os
import shutil
import time
import unittest

from harness import DRIVE, MAIL_TLS, RUN, js, mail_server, pdf, smtp, start, stop

KEYCHAIN = """#!/bin/bash
[ "$1 $3 $5" = "find-generic-password local.kindle-zotero me@example.com" ] && echo secretpass
"""


class ZoteroTest(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        start()
        cls.mail = mail_server()
        os.makedirs(RUN + "/bin", exist_ok=True)
        with open(RUN + "/bin/security", "w") as f:
            f.write(KEYCHAIN)
        os.chmod(RUN + "/bin/security", 0o755)

    @classmethod
    def tearDownClass(cls):
        cls.mail.kill()
        cls.mail.wait()
        stop()

    def setUp(self):
        smtp(mails=[], calls=0, auth=[], say=[], drop="", password="secretpass", size=35882577)
        shutil.rmtree(RUN + "/home/Library", ignore_errors=True)
        shutil.rmtree(RUN + "/home/.kindle-zotero", ignore_errors=True)
        os.makedirs(DRIVE + "/Kindle")
        js(
            """Zotero.isMac=true; K.keychainTool=RUN+'/bin/security'; let ids=await Zotero.DB.columnQueryAsync("SELECT itemID FROM items WHERE libraryID=1 AND itemID NOT IN (SELECT itemID FROM itemAttachments WHERE parentItemID IS NOT NULL) AND itemID NOT IN (SELECT itemID FROM itemNotes WHERE parentItemID IS NOT NULL) AND itemID NOT IN (SELECT itemID FROM itemAnnotations)"); await Zotero.Items.erase(ids); for(let c of Zotero.Collections.getByLibrary(1,true)) await c.eraseTx().catch(()=>{});
        K.state={sent:{},seen:{},failed:{},told:{},noPDF:{},skipped:{},approved:{},log:[]}; K.asked=[]; K.answer=null; K._askReal??=K._ask; K._ask=t=>{K.asked.push(t); return K.answer}; K._words.clear(); K.waiting=0; for (let [k,v] of Object.entries({enabled:true,tag:"kindle",automatic:false,collectionInTitle:true,kindleEmail:"me@kindle.example",smtpUser:"me@example.com",smtpHost:"localhost",smtpPort:MAIL_TLS,folder:"",dailyLimit:400,emailLimitMB:18,waitSeconds:-60,askedTakeOver:true})) K.pref(k,v);
        K.pref("password","secretpass"); K.popups=[]; K.popup=t=>K.popups.push(t); await K.save();""",
            MAIL_TLS=MAIL_TLS,
            RUN=RUN,
        )

    def paper(self, title="Attention <i>Things</i>: Über alles", seed=1, tag="kindle", colls=[], parent=True, name=None):
        p = RUN + "/p%d.pdf" % seed
        pdf(p, seed)
        return js(
            """let it=null; if(parent){it=new Zotero.Item("journalArticle"); it.setField("title",title); it.setField("date","2017-06-12"); it.setCreators([{lastName:"Müller",firstName:"A",creatorType:"author"}]); it.setCollections(colls); if(tag) it.addTag(tag); await it.saveTx();}
        let a=await Zotero.Attachments.importFromFile({file:p,...(it?{parentItemID:it.id}:{collections:colls,libraryID:1})}); if(!it&&tag){a.addTag(tag); await a.saveTx();} return {k:a.key,p:it&&it.key,id:a.id,path:await a.getFilePathAsync()}""",
            title=title,
            p=p,
            tag=tag,
            colls=colls,
            parent=parent,
        )

    def tags(self, x):
        return js("let i=Zotero.Items.getByLibraryAndKey(1,k); return i.getTags().map(t=>t.tag).sort()", k=x["p"] or x["k"])

    def tag(self, x, t="kindle"):
        js("let i=Zotero.Items.getByLibraryAndKey(1,k); i.addTag(t); await i.saveTx()", k=x["p"] or x["k"], t=t)

    def sync(self, **o):
        return js("return await K.sync(o)", o=o)

    def names(self):
        return [m["name"] for m in smtp()["mails"]]

    def state(self):
        return js("return K.state")

    def kids(self, p):
        return js(
            'let i=Zotero.Items.getByLibraryAndKey(1,p); let o=[]; for(let a of Zotero.Items.get(i.getAttachments())) if(a.getField("title")=="Kindle annotated") o.push({k:a.key,path:await a.getFilePathAsync(),tags:a.getTags().map(t=>t.tag)}); return o',
            p=p,
        )

    def collection(self, name, up=None):
        return js(
            "let c=new Zotero.Collection({name}); c.libraryID=1; if(up) c.parentKey=up; await c.saveTx(); return c.key", name=name, up=up
        )

    def log(self):
        return " | ".join(x[1] for x in self.state()["log"])

    def script(self, **c):
        h = RUN + "/home/.kindle-zotero"
        os.makedirs(h)
        os.makedirs(RUN + "/home/Library/LaunchAgents")
        open(RUN + "/home/Library/LaunchAgents/local.kindle-zotero.plist", "w").close()
        json.dump(
            {
                "smtp_user": "me@example.com",
                "kindle_email": "k@kindle.example",
                "smtp_host": "localhost",
                "smtp_port": MAIL_TLS,
                "tag": "kindle",
                "automatic": False,
                **c,
            },
            open(h + "/config.json", "w"),
        )
        open(h + "/kz", "w").write(
            '#!/bin/bash\necho "$@" >> "$HOME/.kindle-zotero/calls"\nrm "$HOME/Library/LaunchAgents/local.kindle-zotero.plist"\n'
        )
        return h

    def nopdf(self, doi="10.1000/x"):
        return {
            "k": None,
            "p": js(
                'let n=new Zotero.Item("journalArticle"); n.setField("title","A paper without a PDF"); if(doi) n.setField("DOI",doi); n.addTag("kindle"); await n.saveTx(); return n.key',
                doi=doi,
            ),
        }
