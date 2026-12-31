"""Sending, bringing back, result tags, missing PDFs and duplicates."""

import hashlib
import json
import os
import random
import shutil
import time

import pymupdf

from base import ZoteroTest
from harness import DRIVE, MAIL_STARTTLS, MAIL_TLS, RUN, annotate, js, pdf, smtp


class SyncTest(ZoteroTest):
    def test_tagged_paper_once(self):
        a = self.collection("Physics")
        b = self.collection("Optics / é", a)
        x = self.paper(colls=[b])
        self.paper("Untagged", 2, tag=None)
        y = self.paper("Loose", 3, tag="Kindle", parent=False)
        self.assertEqual(self.sync(), 0)
        self.assertEqual(self.sync(), 0)
        m = smtp()["mails"]
        self.assertEqual(
            sorted(z["name"] for z in m),
            sorted(["Physics - Optics e - Muller 2017 Attention Things Uber alles zk%s.pdf" % x["k"], "p3 zk%s.pdf" % y["k"]]),
        )
        z = [q for q in m if x["k"] in q["name"]][0]
        self.assertEqual(z["sha"], hashlib.sha256(open(x["path"], "rb").read()).hexdigest())
        self.assertLess(z["maxline"], 100)
        self.assertEqual((z["to"], z["from"]), ("<me@kindle.example>", "<me@example.com>"))
        self.assertEqual(smtp()["auth"][0], ["me@example.com", True])
        self.assertTrue(z["date"] and z["id"])

    def test_chinese(self):
        c = self.collection("物理学")
        x = self.paper("量子计算导论：一种用于大规模并行计算问题的通用理论方法与应用研究", colls=[c])
        self.sync()
        self.assertEqual(
            self.names(), ["物理学 - Muller 2017 量子计算导论 一种用于大规模并行计算问题的通用理论方法与应用研究 zk%s.pdf" % x["k"]]
        )

    def test_first_pdf_only_and_no_pdf(self):
        x = self.paper()
        pdf(RUN + "/s.pdf", 9)
        js(
            'let i=Zotero.Items.getByLibraryAndKey(1,p); await Zotero.Promise.delay(1100); await Zotero.Attachments.importFromFile({file:f,parentItemID:i.id}); let n=new Zotero.Item("book"); n.setField("title","Empty"); n.addTag("kindle"); await n.saveTx();',
            p=x["p"],
            f=RUN + "/s.pdf",
        )
        self.sync()
        self.sync()
        self.assertEqual(len(self.names()), 1)
        self.assertIn(x["k"], self.names()[0])
        self.assertEqual(self.log().count("No PDF found for: Empty"), 1)

    def test_waits_for_new_paper_then_sends_itself(self):
        js("K.pref('waitSeconds',7)")
        x = self.paper()
        self.sync()
        self.assertEqual(self.names(), [])
        time.sleep(12)
        self.assertEqual(len(self.names()), 1)

    def test_tagging_starts_a_sync(self):
        x = self.paper(tag=None)
        js('let i=Zotero.Items.getByLibraryAndKey(1,p); i.addTag("kindle"); await i.saveTx();', p=x["p"])
        time.sleep(11)
        self.assertEqual(len(self.names()), 1)

    def test_starttls_and_bad_certificate(self):
        js("K.pref('smtpPort',p)", p=MAIL_STARTTLS)
        self.paper()
        self.assertEqual(self.sync(), 0)
        self.assertEqual((len(self.names()), smtp()["auth"][-1][1]), (1, True))
        smtp(starttls=False)
        self.paper("B", 2)
        self.assertEqual(self.sync(), 1)
        self.assertIn("does not offer a secure", self.log())
        smtp(starttls=True)
        self.assertEqual(len(smtp()["auth"]), 1)
        js("K.pref('smtpHost','127.0.0.1'); K.pref('smtpPort',p); K.state.mail=null", p=MAIL_TLS)
        self.assertEqual(self.sync(), 1)
        self.assertIn("is not safe", self.state()["mail"]["why"])
        self.assertEqual(len(smtp()["auth"]), 1)

    def test_wrong_password_waits(self):
        smtp(password="other")
        [self.paper("P%d" % i, i + 1) for i in range(3)]
        self.assertEqual(self.sync(), 1)
        self.assertEqual(self.sync(), 0)
        self.assertEqual(smtp()["calls"], 1)
        self.assertIn("refused the password", self.log())
        self.assertEqual(self.state()["sent"], {})
        smtp(password="new")
        js("await K.savePassword('new')")
        self.assertEqual(self.sync(), 0)
        self.assertEqual(len(self.names()), 3)

    def test_refused_for_now(self):
        [self.paper("P%d" % i, i + 1) for i in range(4)]
        smtp(say=["250 ok", "550-5.4.5 Daily user sending\r\n550 5.4.5 limit exceeded"])
        self.assertEqual(self.sync(), 1)
        self.assertIn("Daily user sending", self.log())
        self.assertEqual((len(self.names()), smtp()["calls"], len(self.state()["sent"])), (1, 2, 1))
        self.sync()
        self.assertEqual(smtp()["calls"], 2)
        self.assertEqual(self.sync(asked=True), 0)
        self.assertEqual(len(set(self.names())), 4)
        self.assertNotIn("mail", self.state())

    def test_bad_papers_do_not_block(self):
        w = self.paper("Web", 1)
        open(w["path"], "w").write("<html>" + "x" * 3000)
        l = self.paper("Locked", 2)
        d = pymupdf.open(l["path"])
        d.save(RUN + "/l.pdf", encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="a", owner_pw="b")
        shutil.copy(RUN + "/l.pdf", l["path"])
        self.paper("Good", 3)
        self.paper("Refused", 4)
        smtp(say=["552 5.7.0 content"])
        self.assertEqual(self.sync(), 3)
        o = self.log()
        self.assertIn("not a real PDF", o)
        self.assertIn("locked with a password", o)
        self.assertIn("552", o)
        self.assertEqual(len(self.names()), 1)
        self.assertEqual(self.sync(), 0)
        self.assertEqual([self.tags(q) for q in (w, l)], [["kindle-failed"]] * 2)
        self.assertEqual(len(self.state()["failed"]), 3)
        pdf(w["path"], 1)
        self.assertEqual(self.sync(asked=True), 0)
        self.assertEqual(len(self.names()), 1)
        self.tag(w)
        self.tag(l)
        self.assertEqual(self.sync(), 1)
        self.assertEqual(len(self.names()), 2)
        self.assertEqual([self.tags(q) for q in (w, l)], [["kindle-sent"], ["kindle-failed"]])
        self.assertEqual(len(self.state()["failed"]), 2)

    def test_connection_drops(self):
        x = self.paper()
        d = pymupdf.open(x["path"])
        d.embfile_add("r", os.urandom(9_000_000))
        d.save(RUN + "/b.pdf")
        shutil.copy(RUN + "/b.pdf", x["path"])
        smtp(drop="mid")
        self.assertEqual(self.sync(), 1)
        self.assertEqual(self.state()["sent"], {})
        smtp(drop="end")
        self.assertEqual(self.sync(), 1)
        self.assertIn("uncertain", self.state()["sent"][x["k"]]["state"])
        self.assertIn("may not have arrived", self.log())
        smtp(drop="")
        self.sync()
        self.sync(asked=True)
        self.assertEqual(len(self.names()), 1)
        js("K.Mail.timeout=600; ")
        smtp(drop="hang")
        self.paper("B", 2)
        t = time.time()
        self.assertEqual(self.sync(), 1)
        self.assertLess(time.time() - t, 15)
        js("K.Mail.timeout=15000")

    def test_offline(self):
        js("K.pref('smtpPort',9)")
        [self.paper("P%d" % i, i + 1) for i in range(3)]
        self.assertEqual(self.sync(), 1)
        self.assertEqual(js("return K.popups"), [])
        self.assertEqual(self.log().count("no connection"), 1)
        js("K.pref('smtpPort',p)", p=MAIL_TLS)
        self.assertEqual(self.sync(), 0)
        self.assertEqual(len(self.names()), 3)

    def test_many_are_held(self):
        js(
            """for(let i=0;i<21;i++){let it=new Zotero.Item("book"); it.setField("title","M"+i); it.addTag("kindle"); await it.saveTx(); await Zotero.Attachments.importFromFile({file:f,parentItemID:it.id});}""",
            f=[pdf(RUN + "/m.pdf", 5), RUN + "/m.pdf"][1],
        )
        self.assertEqual(self.sync(), 0)
        self.assertEqual((self.names(), js("return K.waiting")), ([], 21))
        js("K.pref('dailyLimit',19)")
        self.sync(many=True)
        self.assertEqual(len(self.names()), 19)
        self.assertIn("rest goes tomorrow", self.log())
        js("K.pref('dailyLimit',400)")
        self.sync()
        self.assertEqual((len(set(self.names())), js("return K.waiting")), (21, 0))

    def test_automatic(self):
        self.paper("Old", 1, tag=None)
        js("K.pref('automatic',true)")
        self.sync()
        time.sleep(1.1)
        x = self.paper("New", 2, tag=None)
        self.sync()
        self.assertEqual([x["k"] in n for n in self.names()], [True])
        js("K.pref('automatic',false)")
        self.paper("Later", 3, tag=None)
        self.sync()
        js("K.pref('automatic',true)")
        time.sleep(1.1)
        self.sync()
        self.assertEqual(len(self.names()), 1)

    def test_round_trip(self):
        x = self.paper()
        before = open(x["path"], "rb").read()
        self.sync()
        f = DRIVE + "/Kindle/" + self.names()[0]
        shutil.copy(x["path"], f)
        os.utime(f, (1.7e9,) * 2)
        self.sync()
        self.assertIn("Same as the original", self.log())
        self.assertEqual(self.kids(x["p"]), [])
        annotate(x["path"], f, age=100)
        self.assertEqual(self.sync(), 0)
        self.sync()
        k = self.kids(x["p"])
        self.assertEqual(len(k), 1, self.log())
        self.assertEqual(k[0]["tags"], ["from-kindle"])
        self.assertEqual(open(k[0]["path"], "rb").read(), open(f, "rb").read())
        self.assertEqual(open(x["path"], "rb").read(), before)
        annotate(x["path"], f, (2, 5), age=30)
        self.sync()
        k2 = self.kids(x["p"])
        self.assertEqual([q["k"] for q in k2], [k[0]["k"]])
        self.assertEqual(open(k2[0]["path"], "rb").read(), open(f, "rb").read())
        annotate(x["path"], DRIVE + "/Kindle/late " + self.names()[0], (9,), age=9999)
        self.sync()
        self.assertIn("Older than", self.log())
        open(k2[0]["path"], "ab").write(b"\n")
        annotate(x["path"], f, (2, 5, 7), age=10)
        self.sync()
        self.assertEqual(len(self.kids(x["p"])), 2)
        js(
            'for(let a of Zotero.Items.get(Zotero.Items.getByLibraryAndKey(1,p).getAttachments())) if(a.key!=k){a.addTag("kindle"); await a.saveTx()}',
            p=x["p"],
            k=x["k"],
        )
        self.sync()
        self.assertEqual(len(self.names()), 1)

    def test_other_names_and_strangers(self):
        x = self.paper("A", 1)
        y = self.paper("B", 2, parent=False)
        self.sync()
        n = [q for q in self.names() if x["k"] in q][0]
        os.makedirs(DRIVE + "/Kindle Scribe/sub")
        os.makedirs(DRIVE + "/Kindle Inbox")
        annotate(x["path"], DRIVE + "/Kindle Scribe/sub/" + n.replace(" ", "_").lower())
        annotate(y["path"], DRIVE + "/Kindle/Exported.pdf")
        pdf(DRIVE + "/Kindle/stranger.pdf", 77)
        pdf(DRIVE + "/Kindle Inbox/in.pdf", 78)
        os.utime(DRIVE + "/Kindle/stranger.pdf", (1.7e9,) * 2)
        self.assertEqual(self.sync(), 0)
        self.sync()
        o = self.log()
        self.assertEqual(o.count("left alone: stranger"), 1)
        self.assertNotIn("in.pdf", o)
        self.assertEqual(len(self.kids(x["p"])), 1)
        self.assertEqual(
            js('return (await Zotero.Items.getAll(1,true)).filter(i=>i.isAttachment()&&i.getField("title")=="Kindle annotated").length'), 1
        )

    def test_same_pdf_twice(self):
        x = self.paper("T", 1)
        y = self.paper("T", 1)
        self.sync()
        annotate(x["path"], DRIVE + "/Kindle/Exported.pdf")
        self.sync()
        self.assertEqual(len(self.kids(x["p"])) + len(self.kids(y["p"])), 1, self.log())

    def test_versions_are_not_mixed_up(self):
        x = self.paper("V1", 1)
        y = self.paper("V2", 2)
        d = pymupdf.open(x["path"])
        [d[0].insert_text((72, 700 + i * 12), " ".join("extra%d%d" % (i, j) for j in range(8)), fontsize=9) for i in range(5)]
        d.save(RUN + "/v.pdf")
        shutil.copy(RUN + "/v.pdf", y["path"])
        self.sync()
        annotate(x["path"], DRIVE + "/Kindle/Exported.pdf")
        self.sync()
        self.assertEqual(self.kids(x["p"]) + self.kids(y["p"]), [])
        self.assertIn("left alone", self.log())

    def test_partial_file(self):
        x = self.paper()
        self.sync()
        f = DRIVE + "/Kindle/" + self.names()[0]
        annotate(x["path"], f)
        b = open(f, "rb").read()
        open(f, "wb").write(b[: len(b) // 2])
        os.utime(f, (1.7e9,) * 2)
        self.sync()
        self.assertIn("Still arriving", self.log())
        self.assertEqual(self.kids(x["p"]), [])
        open(f, "wb").write(b)
        self.sync()
        self.assertEqual(len(self.kids(x["p"])), 1)

    def test_test_page(self):
        js("await K.sendTest()")
        self.assertEqual(self.names(), ["KindleBridge test page.pdf"])
        b = js("return Array.from(K._testPage())")
        d = pymupdf.open(stream=bytes(b))
        self.assertIn("Highlight this sentence", d[0].get_text())
        d.save(DRIVE + "/Kindle/KindleBridge test page.pdf")
        os.utime(DRIVE + "/Kindle/KindleBridge test page.pdf", (1.7e9,) * 2)
        self.sync()
        self.assertIn("Both directions work", self.log())

    def test_too_big(self):
        x = self.paper()
        js("K.pref('emailLimitMB',0)")
        self.assertEqual(self.sync(), 0)
        self.assertEqual(self.names(), [])
        self.assertEqual(len(os.listdir(DRIVE + "/Kindle Inbox")), 1)

    def test_big_mail(self):
        x = self.paper()
        d = pymupdf.open(x["path"])
        d.embfile_add("r", os.urandom(16_500_000))
        d.save(RUN + "/b.pdf")
        shutil.copy(RUN + "/b.pdf", x["path"])
        t = time.time()
        self.assertEqual(self.sync(), 0, self.log())
        m = smtp()["mails"][0]
        self.assertEqual(m["sha"], hashlib.sha256(open(x["path"], "rb").read()).hexdigest())
        self.assertLess(time.time() - t, 40)
        smtp(size=1000)
        self.paper("B", 2)
        self.assertEqual(self.sync(), 1)
        self.assertIn("too big for your mail", self.log())

    def test_history_survives_damage(self):
        self.paper()
        self.sync()
        f = RUN + "/data/kindlebridge.json"
        open(f, "w").write('{"sent":{')
        js("await K.load()")
        self.assertEqual(len(self.state()["sent"]), 1)
        self.sync()
        self.assertEqual(len(self.names()), 1)
        for q in (f, f + ".bak"):
            open(q, "w").write("x")
        self.assertIn("can't be read", js("try{await K.load()}catch(e){return e.message}"))
        os.remove(f)
        os.remove(f + ".bak")

    def test_send_again_from_menu(self):
        x = self.paper(tag=None)
        js("await K.sendItems([Zotero.Items.getByLibraryAndKey(1,p)])", p=x["p"])
        self.assertEqual(len(self.names()), 1)
        self.assertEqual(js("return K.popups.at(-1)"), "Sent to your Kindle.")
        js("await K.sync({asked:true,only:[Zotero.Items.getByLibraryAndKey(1,k)]})", k=x["k"])
        self.assertEqual(len(self.names()), 2)

    def test_take_over(self):
        x = self.paper("Sent by script", 1)
        y = self.paper("New", 2)
        h = self.script()
        back = DRIVE + "/Kindle/a.pdf"
        annotate(x["path"], back)
        json.dump(
            {
                "sent": {
                    x["k"]: {"name": "Old name zk%s.pdf" % x["k"], "when": "2026-12-30 23:00:00", "state": "emailed", "parent": x["p"]}
                },
                "seen": {},
            },
            open(h + "/state.json", "w"),
        )
        js("for(let k of ['password','smtpUser','kindleEmail','smtpHost']) K.pref(k,''); K.pref('enabled',false)")
        js("K.pref('enabled',true)")
        self.assertIsNone(self.sync())
        self.assertEqual(self.names(), [])
        js("K.pref('enabled',false)")
        r = js("return await K.takeOver()")
        self.assertEqual(r, {"papers": 1, "missing": ""})
        self.assertEqual(open(h + "/calls").read(), "unschedule\n")
        self.assertEqual(js("return K.state.sent[k].when>1.7e12", k=x["k"]), True)
        self.assertEqual(self.sync(), 0, self.log())
        self.assertEqual([y["k"] in n for n in self.names()], [True])
        self.assertEqual(len(self.kids(x["p"])), 1)
        self.assertEqual(smtp()["mails"][0]["to"], "<k@kindle.example>")

    def test_take_over_needs_history(self):
        h = self.script()
        open(h + "/state.json", "w").write("x")
        js("K.pref('enabled',false)")
        self.assertIn("can't be read", js("try{await K.takeOver()}catch(e){return e.message}"))
        self.assertFalse(js("return K.pref('enabled')"))
        self.assertFalse(os.path.exists(h + "/calls"))

    def test_tag_shows_result_and_resends(self):
        x = self.paper()
        y = self.paper("Loose", 3, parent=False)
        m = js("return Zotero.Items.getByLibraryAndKey(1,k).dateModified", k=x["p"])
        time.sleep(1.1)
        self.sync()
        self.assertEqual((self.tags(x), self.tags(y)), (["kindle-sent"],) * 2)
        self.assertEqual(js("return Zotero.Items.getByLibraryAndKey(1,k).dateModified", k=x["p"]), m)
        self.sync()
        self.assertEqual(len(self.names()), 2)
        annotate(x["path"], DRIVE + "/Kindle/" + [n for n in self.names() if x["k"] in n][0])
        self.sync()
        self.assertEqual(len(self.kids(x["p"])), 1)
        pdf(x["path"], 50)
        self.tag(x, "Kindle")
        self.assertEqual(self.sync(), 0)
        self.assertEqual(len(self.names()), 3)
        self.assertEqual(self.tags(x), ["kindle-sent"])
        self.assertEqual(smtp()["mails"][-1]["sha"], hashlib.sha256(open(x["path"], "rb").read()).hexdigest())
        self.sync()
        self.assertEqual(len(self.names()), 3)
        self.assertEqual(js("return K.asked"), [])
        self.assertTrue(self.state()["sent"][x["k"]]["back"])
        self.assertEqual(len(self.kids(x["p"])), 1)

    def test_own_tags_start_no_sync(self):
        self.paper()
        js("K._soonTimer&&clearTimeout(K._soonTimer); K._soonTimer=null")
        self.sync()
        self.assertTrue(js("return !K._soonTimer"))

    def test_trouble_keeps_the_tag(self):
        x = self.paper()
        smtp(password="other")
        self.sync()
        self.assertEqual(self.tags(x), ["kindle"])
        smtp(password="secretpass")
        js("K.pref('smtpPort',9)")
        self.sync(asked=True)
        self.assertEqual(self.tags(x), ["kindle"])
        js("K.pref('smtpPort',p)", p=MAIL_TLS)
        self.sync(asked=True)
        self.assertEqual(self.tags(x), ["kindle-sent"])
        self.tag(x)
        js("K.pref('smtpPort',9)")
        self.sync()
        self.assertEqual(self.tags(x), ["kindle", "kindle-sent"])
        js("K.pref('smtpPort',p)", p=MAIL_TLS)
        self.sync()
        self.assertEqual((self.tags(x), len(self.names())), (["kindle-sent"], 2))

    def test_uncertain_is_failed_and_resends(self):
        x = self.paper()
        smtp(drop="end")
        self.sync()
        self.assertEqual(self.tags(x), ["kindle-failed"])
        n = len(self.names())
        smtp(drop="")
        self.sync()
        self.assertEqual(len(self.names()), n)
        self.tag(x)
        self.sync()
        self.assertEqual((len(self.names()), self.tags(x)), (n + 1, ["kindle-sent"]))

    def test_closed_between_sending_and_tagging(self):
        x = self.paper()
        y = self.paper("Other paper", 2)
        js("K._mark_=K._mark; K._mark=async()=>{throw Error('busy')}")
        self.assertEqual(self.sync(), 0)
        self.assertEqual(self.tags(x), ["kindle"])
        self.sync()
        self.assertEqual(len(self.names()), 2)
        js("K._mark=K._mark_")
        self.sync()
        self.assertEqual((len(self.names()), self.tags(x), self.tags(y)), (2, ["kindle-sent"], ["kindle-sent"]))

    def test_old_history_is_not_resent(self):
        x = self.paper()
        y = self.paper("Never tagged", 2, tag=None)
        z = self.paper("New one", 3)
        js("for(let k of ks) K.state.sent[k]={name:k,when:Date.now()-1e8,state:'emailed',parent:null}", ks=[x["k"], y["k"]])
        self.sync()
        self.assertEqual([z["k"] in n for n in self.names()], [True])
        self.assertEqual([self.tags(q) for q in (x, y, z)], [["kindle-sent"]] * 3)
        self.tag(y)
        self.sync()
        self.assertEqual(len(self.names()), 2)

    def test_tag_on_a_supplement(self):
        x = self.paper(tag=None)
        pdf(RUN + "/s.pdf", 9)
        k = js(
            'await Zotero.Promise.delay(1100); let i=Zotero.Items.getByLibraryAndKey(1,p); let a=await Zotero.Attachments.importFromFile({file:f,parentItemID:i.id}); a.addTag("kindle"); await a.saveTx(); return a.key',
            p=x["p"],
            f=RUN + "/s.pdf",
        )
        self.sync()
        self.assertEqual([k in n for n in self.names()], [True])
        self.assertEqual((self.tags(x), self.tags({"p": None, "k": k})), ([], ["kindle-sent"]))
        js('let a=Zotero.Items.getByLibraryAndKey(1,k); a.addTag("kindle"); await a.saveTx()', k=k)
        self.tag(x)
        self.sync()
        self.assertEqual(len(self.names()), 3)
        self.assertEqual((self.tags(x), self.tags({"p": None, "k": k}), js("return K.asked")), (["kindle-sent"], ["kindle-sent"], []))

    def test_missing_pdf_is_found(self):
        x = self.nopdf()
        pdf(RUN + "/f.pdf", 8)
        js(
            "Zotero.Attachments._a??=Zotero.Attachments.addAvailableFile; K.looked=0; Zotero.Attachments.addAvailableFile=async i=>{K.looked++; return Zotero.Attachments.importFromFile({file:f,parentItemID:i.id})}",
            f=RUN + "/f.pdf",
        )
        self.sync()
        self.assertEqual(js("return K.looked"), 1)
        time.sleep(3.5)
        self.assertEqual((len(self.names()), self.tags(x)), (1, ["kindle-sent"]))
        self.assertEqual(self.state()["noPDF"], {})

    def test_missing_pdf_comes_later(self):
        x = self.nopdf()
        js(
            "Zotero.Attachments._a??=Zotero.Attachments.addAvailableFile; K.looked=0; Zotero.Attachments.addAvailableFile=async i=>{K.looked++; return false}"
        )
        self.sync()
        self.sync()
        self.sync(asked=True)
        self.assertEqual((js("return K.looked"), self.log().count("No PDF found"), self.tags(x)), (1, 1, ["kindle"]))
        js("K.state.noPDF[k].next=0", k=x["p"])
        self.sync()
        self.assertEqual((js("return K.looked"), self.log().count("No PDF found")), (2, 1))
        pdf(RUN + "/f.pdf", 8)
        js(
            "await Zotero.Attachments.importFromFile({file:f,parentItemID:Zotero.Items.getByLibraryAndKey(1,k).id})",
            f=RUN + "/f.pdf",
            k=x["p"],
        )
        self.sync()
        self.assertEqual((len(self.names()), self.tags(x), self.state()["noPDF"]), (1, ["kindle-sent"], {}))

    def test_search_that_breaks_harms_nothing(self):
        self.nopdf()
        self.paper("Fine paper", 2)
        js("Zotero.Attachments._a??=Zotero.Attachments.addAvailableFile; Zotero.Attachments.addAvailableFile=async i=>{throw Error('x')}")
        self.assertEqual(self.sync(), 0)
        self.assertEqual(len(self.names()), 1)

    def test_duplicate_is_asked(self):
        x = self.paper("The same long title", 1)
        self.sync()
        y = self.paper("The Same Long Title!", 2)
        z = self.paper("Something else", 3)
        js("K.answer=null")
        self.sync()
        self.assertEqual(len(self.names()), 2)
        q = js("return K.asked")
        self.assertEqual(len(q), 1)
        self.assertIn("The Same Long Title!", q[0])
        self.assertEqual(self.tags(y), ["kindle"])
        js("K.answer=false")
        self.sync()
        self.assertEqual((len(self.names()), self.tags(y)), (2, []))
        self.sync()
        self.assertEqual(len(js("return K.asked")), 2)
        self.assertIn("sent before", self.log())
        js("K.answer=true")
        self.tag(y)
        self.sync()
        self.assertEqual((len(self.names()), self.tags(y)), (3, ["kindle-sent"]))
        self.tag(y)
        self.sync()
        self.assertEqual((len(self.names()), len(js("return K.asked"))), (4, 3))

    def test_duplicate_yes_is_remembered(self):
        self.paper("The same long title", 1)
        self.sync()
        y = self.paper("The same long title", 2)
        js("K.answer=true; K._send_=K._send; K._send=async o=>o.only?1:K._send_(o)")
        self.sync()
        js("K._send=K._send_; K.answer=false")
        self.sync()
        self.assertEqual((len(self.names()), len(js("return K.asked"))), (2, 1))

    def test_duplicates_in_one_go_and_doi(self):
        x = self.paper("First title here", 1)
        y = self.paper("Another title here", 2)
        js(
            "for(let k of ks){let i=Zotero.Items.getByLibraryAndKey(1,k); i.setField('DOI',k==ks[0]?'10.1000/ABC':'https://doi.org/10.1000/abc'); await i.saveTx()}; K.answer=false",
            ks=[x["p"], y["p"]],
        )
        self.sync()
        self.assertEqual((len(self.names()), len(js("return K.asked"))), (1, 1))

    def test_same_title_other_author(self):
        self.paper("Annual review of things", 1)
        y = self.paper("Annual review of things", 2)
        js(
            "let i=Zotero.Items.getByLibraryAndKey(1,k); i.setCreators([{lastName:'Chen',firstName:'B',creatorType:'author'}]); await i.saveTx()",
            k=y["p"],
        )
        self.sync()
        self.assertEqual((len(self.names()), js("return K.asked")), (2, []))

    def test_duplicate_of_deleted_paper(self):
        x = self.paper("The same long title", 1)
        self.sync()
        js("await Zotero.Items.erase([Zotero.Items.getByLibraryAndKey(1,k).id]); K.answer=false", k=x["p"])
        self.paper("The same long title", 2)
        self.sync()
        self.assertEqual((len(self.names()), len(js("return K.asked"))), (1, 1))

    def test_duplicate_when_adding_automatically(self):
        self.paper("The same long title", 1)
        js("K.pref('automatic',true); K.answer=false")
        self.sync()
        time.sleep(1.1)
        self.paper("The same long title", 2, tag=None)
        self.sync()
        self.sync()
        self.assertEqual((len(self.names()), len(js("return K.asked"))), (1, 1))
        w = self.paper("Broken one", 5, tag=None)
        open(w["path"], "w").write("<html>" + "x" * 3000)
        self.assertEqual(self.sync(), 1)
        self.assertEqual(self.sync(), 0)
        self.assertEqual(self.tags(w), ["kindle-failed"])

    def test_duplicate_from_menu_and_real_question(self):
        x = self.paper("The same long title", 1)
        self.sync()
        y = self.paper("The same long title", 2, tag=None)
        r = js(
            """K._ask=K._askReal; let press=async n=>{for(let i=0;i<50;i++){ await Zotero.Promise.delay(100); for(let w of Services.wm.getEnumerator(null)) for(let f of [w,...(w.gDialogBox?._dialog?._frame?[w.gDialogBox._dialog._frame.contentWindow]:[])]) { let d=f.document?.getElementById("commonDialog")||f.document?.querySelector("dialog"); if(d&&d.getButton){ let t=[d.getButton("accept").label,d.getButton("cancel").label]; await Zotero.Promise.delay(300); d.getButton(n).click(); return t; } } } throw Error("no dialog")}
          let it=Zotero.Items.getByLibraryAndKey(1,p); let a=press("cancel"); await K.sendItems([it]); let t=await a; let n1=K.state.sent[k]; let b=press("accept"); await K.sendItems([it]); await b; return [t,!!n1,!!K.state.sent[k]]""",
            p=y["p"],
            k=y["k"],
        )
        self.assertEqual(r, [["Send Anyway", "Don't Send"], False, True])
        self.assertEqual(len(self.names()), 2)
