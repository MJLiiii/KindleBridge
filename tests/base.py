"""A test case with an empty library, and helpers to fill it."""

import os
import shutil
import unittest

from harness import DRIVE, MAIL_TLS, RUN, js, mail_server, pdf, smtp, start, stop


class ZoteroTest(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        start()
        cls.mail = mail_server()

    @classmethod
    def tearDownClass(cls):
        cls.mail.kill()
        cls.mail.wait()
        stop()

    def setUp(self):
        smtp(mails=[], calls=0, auth=[], say=[], drop="", password="secretpass", size=35882577)
        shutil.rmtree(RUN + "/home/Library", ignore_errors=True)
        os.makedirs(DRIVE + "/Kindle")
        js(
            """
            Zotero.isMac = true;
            let ids = await Zotero.DB.columnQueryAsync(`SELECT itemID FROM items WHERE libraryID=1
                AND itemID NOT IN (SELECT itemID FROM itemAttachments WHERE parentItemID IS NOT NULL)
                AND itemID NOT IN (SELECT itemID FROM itemAnnotations)`);
            await Zotero.Items.erase(ids);
            for (let c of Zotero.Collections.getByLibrary(1, true)) await c.eraseTx().catch(() => {});
            K.state = { sent: {}, seen: {}, told: {}, log: [], tested: false };
            K._words.clear();
            for (let [name, value] of Object.entries({ collectionInTitle: true, kindleEmail: "me@kindle.example", smtpUser: "me@example.com",
                smtpHost: "localhost", smtpPort: port, folder: "", emailLimitMB: 18, password: "secretpass" })) K.pref(name, value);
            K.popups = [];
            K.popup = text => { K.popups.push(text); return { close() {} }; };
            K.asked = [];
            K.answer = false;
            K._confirm = text => { K.asked.push(text); return K.answer; };
            await K.save();""",
            port=MAIL_TLS,
        )

    def paper(self, title="Attention <i>Things</i>: Über alles", seed=1, tag=None, colls=[], parent=True, name=None):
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

    def send(self, *papers):
        """Select these in Zotero and choose Send to Kindle. Returns the last message."""
        keys = [x["p"] or x["k"] for x in papers]
        js("await K.sendItems(keys.map(k => Zotero.Items.getByLibraryAndKey(1, k)))", keys=keys)
        return self.popup()

    def popup(self):
        return js("return K.popups.at(-1)") or ""

    def receive(self):
        """Look for annotated copies, as the plugin does every five minutes."""
        js("await K.receive()")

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

    def notes(self, x):
        """The notes under a paper, as [key, HTML]."""
        return js(
            """let i = Zotero.Items.getByLibraryAndKey(1, k); await Zotero.Items.loadDataTypes(Zotero.Items.get(i.getNotes()));
            return Zotero.Items.get(i.getNotes()).map(n => [n.key, n.getNote()])""",
            k=x["p"],
        )
