"""Sending what was chosen, and saying clearly what happened."""

import hashlib
import os
import shutil
import time

import pymupdf

from base import ZoteroTest
from harness import DRIVE, MAIL_STARTTLS, MAIL_TLS, RUN, js, pdf, smtp


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def grow(path, size):
    """Make a PDF bigger without changing its pages."""
    doc = pymupdf.open(path)
    doc.embfile_add("random", os.urandom(size))
    doc.save(RUN + "/bigger.pdf")
    shutil.copy(RUN + "/bigger.pdf", path)


class SendTest(ZoteroTest):
    def test_one_paper(self):
        physics = self.collection("Physics")
        optics = self.collection("Optics / é", physics)
        x = self.paper(colls=[optics])
        self.paper("Not chosen", 2)
        self.assertEqual(self.send(x), "1 paper sent to your Kindle.")
        (mail,) = smtp()["mails"]
        self.assertEqual(mail["name"], f"Physics - Optics e - Muller 2017 Attention Things Uber alles zk{x['k']}.pdf")
        self.assertEqual(mail["sha"], sha(x["path"]))
        self.assertEqual((mail["to"], mail["from"]), ("<me@kindle.example>", "<me@example.com>"))
        self.assertLess(mail["maxline"], 100)
        self.assertTrue(mail["date"] and mail["id"])
        self.assertEqual(smtp()["auth"], [["me@example.com", True]])

    def test_again_and_again(self):
        x = self.paper()
        for _ in range(3):
            self.assertEqual(self.send(x), "1 paper sent to your Kindle.")
        self.assertEqual((len(self.names()), js("return K.asked")), (3, []))

    def test_a_changed_pdf_is_sent_as_it_is_now(self):
        x = self.paper()
        self.send(x)
        pdf(x["path"], 50)
        self.send(x)
        self.assertEqual(smtp()["mails"][1]["sha"], sha(x["path"]))

    def test_nothing_is_sent_by_itself(self):
        """Tags of earlier versions mean nothing any more, and are left alone."""
        x = self.paper(tag="kindle")
        y = self.paper("Sent before", 2, tag="kindle-sent")
        time.sleep(10)
        self.receive()
        self.assertEqual(self.names(), [])
        self.send(x, y)
        self.assertEqual((self.tags(x), self.tags(y)), (["kindle"], ["kindle-sent"]))

    def test_chinese_title(self):
        x = self.paper("量子计算导论：一种用于大规模并行计算问题的通用理论方法与应用研究", colls=[self.collection("物理学")])
        self.send(x)
        self.assertEqual(
            self.names(), [f"物理学 - Muller 2017 量子计算导论 一种用于大规模并行计算问题的通用理论方法与应用研究 zk{x['k']}.pdf"]
        )

    def test_which_pdf(self):
        x = self.paper()
        pdf(RUN + "/supplement.pdf", 9)
        supplement = js(
            """await Zotero.Promise.delay(1100);
            let parentItemID = Zotero.Items.getByLibraryAndKey(1, p).id;
            return (await Zotero.Attachments.importFromFile({ file, parentItemID })).key""",
            p=x["p"],
            file=RUN + "/supplement.pdf",
        )
        self.send(x)
        self.send({"p": None, "k": supplement})
        self.assertEqual([x["k"] in self.names()[0], supplement in self.names()[1]], [True, True])
        self.send(x, {"p": None, "k": x["k"]})  # a paper and its own PDF are one
        self.assertEqual(len(self.names()), 3)

    def test_paper_without_pdf(self):
        x = self.paper()
        empty = {"k": None, "p": js("let b = new Zotero.Item('book'); b.setField('title', 'Empty'); await b.saveTx(); return b.key")}
        self.assertEqual(self.send(x, empty), "1 paper sent to your Kindle. Skipped 1 paper without a PDF.")
        self.assertFalse(js("return K.canSend(Zotero.Items.getByLibraryAndKey(1, k))", k=empty["p"]))

    def test_many_need_a_yes(self):
        pdf(RUN + "/m.pdf", 5)
        js(
            """for (let i = 0; i < 21; i++) {
                let item = new Zotero.Item("book"); item.setField("title", "Book " + i); await item.saveTx();
                await Zotero.Attachments.importFromFile({ file, parentItemID: item.id });
            }""",
            file=RUN + "/m.pdf",
        )
        everything = "await K.sendItems((await Zotero.Items.getAll(1, true)).filter(i => i.isRegularItem()))"
        js(everything)
        self.assertEqual((self.names(), js("return K.asked")), ([], ["Send 21 papers to your Kindle?"]))
        js("K.answer = true;" + everything)
        self.assertEqual((len(set(self.names())), self.popup()), (21, "21 papers sent to your Kindle."))

    def test_double_click_sends_once(self):
        x = self.paper()
        y = self.paper("Another", 2)
        js(
            """let get = k => Zotero.Items.getByLibraryAndKey(1, k);
            await Promise.all([K.sendItems([get(x)]), K.sendItems([get(x)]), K.sendItems([get(y)])])""",
            x=x["p"],
            y=y["p"],
        )
        self.assertEqual(len(self.names()), 2)

    def test_not_set_up_yet(self):
        js("K.pref('kindleEmail', ''); K._open = K.openSettings; K.openSettings = () => K.opened = true")
        self.assertEqual(self.send(self.paper()), "Please add your Kindle's email address first.")
        self.assertEqual((js("return K.opened"), smtp()["calls"]), (True, 0))
        js("K.openSettings = K._open")

    def test_starttls(self):
        js("K.pref('smtpPort', port)", port=MAIL_STARTTLS)
        x = self.paper()
        self.send(x)
        self.assertEqual((len(self.names()), smtp()["auth"]), (1, [["me@example.com", True]]))
        smtp(starttls=False, auth=[])
        try:
            self.assertIn("does not offer a secure connection", self.send(x))
        finally:
            smtp(starttls=True)
        self.assertEqual(smtp()["auth"], [])  # the password never left

    def test_wrong_certificate(self):
        js("K.pref('smtpHost', '127.0.0.1')")
        self.assertIn("is not safe, so nothing was sent", self.send(self.paper()))
        self.assertEqual(smtp()["auth"], [])

    def test_wrong_password_is_tried_once(self):
        smtp(password="other")
        papers = [self.paper(f"Paper {i}", i + 1) for i in range(3)]
        text = self.send(*papers)
        self.assertIn("0 of 3 papers sent.", text)
        self.assertIn("refused the password", text)
        self.assertEqual(smtp()["calls"], 1)

    def test_mail_service_refuses_halfway(self):
        papers = [self.paper(f"Paper {i}", i + 1) for i in range(4)]
        smtp(say=["250 ok", "550-5.4.5 Daily user sending\r\n550 5.4.5 limit exceeded"])
        text = self.send(*papers)
        self.assertIn("1 of 4 papers sent.", text)
        self.assertIn("Daily user sending", text)
        self.assertEqual((smtp()["calls"], len(self.state()["sent"])), (2, 1))

    def test_bad_papers_do_not_stop_the_others(self):
        web = self.paper("Web page", 1)
        with open(web["path"], "w") as f:
            f.write("<html>" + "x" * 3000)
        locked = self.paper("Locked", 2)
        pymupdf.open(locked["path"]).save(RUN + "/l.pdf", encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="a", owner_pw="b")
        shutil.copy(RUN + "/l.pdf", locked["path"])
        smtp(say=["552 5.7.0 content"])
        text = self.send(web, locked, self.paper("Refused", 3), self.paper("Good", 4))
        for words in ("1 of 4 papers sent.", "not a real PDF", "locked with a password", "552"):
            self.assertIn(words, text)
        self.assertEqual(len(self.names()), 1)

    def test_connection_breaks(self):
        x = self.paper()
        grow(x["path"], 9_000_000)
        smtp(drop="mid")
        self.assertIn("Could not send", self.send(x))
        self.assertEqual(self.state()["sent"], {})
        smtp(drop="end")
        self.assertIn("may not have arrived", self.send(x))
        self.assertIn(x["k"], self.state()["sent"])  # if it did arrive, its notes find their way back
        smtp(drop="hang")
        js("K.Mail.timeout = 600")
        started = time.time()
        self.assertIn("did not answer in time", self.send(self.paper("Other", 2)))
        self.assertLess(time.time() - started, 15)
        js("K.Mail.timeout = 15000")
        smtp(drop="")
        self.assertEqual(self.send(x), "1 paper sent to your Kindle.")

    def test_offline(self):
        js("K.pref('smtpPort', 9)")
        x = self.paper()
        self.assertIn("0 of 1 paper sent.", self.send(x, self.paper("Other", 2)).replace("2 papers", "1 paper"))
        self.assertEqual(self.log().count("no connection"), 1)
        js("K.pref('smtpPort', port)", port=MAIL_TLS)
        self.receive()
        self.assertEqual(self.names(), [])  # nothing goes out later by itself
        self.assertEqual(self.send(x), "1 paper sent to your Kindle.")

    def test_big_pdf(self):
        x = self.paper()
        grow(x["path"], 16_500_000)
        started = time.time()
        self.send(x)
        self.assertEqual(smtp()["mails"][0]["sha"], sha(x["path"]))
        self.assertLess(time.time() - started, 40)
        smtp(size=1000)
        self.assertIn("too big for your mail service", self.send(self.paper("Other", 2)))

    def test_too_big_goes_to_the_drive(self):
        js("K.pref('emailLimitMB', 0)")
        self.assertIn("Import it on the Kindle", self.send(self.paper()))
        self.assertEqual((self.names(), len(os.listdir(DRIVE + "/Kindle Inbox"))), ([], 1))

    def test_damaged_history_does_not_stop_sending(self):
        x = self.paper()
        self.send(x)
        file = RUN + "/data/kindlebridge.json"
        with open(file, "w") as f:
            f.write('{"sent":{')
        js("await K.load()")
        self.assertIn(x["k"], self.state()["sent"])  # from the backup
        for name in (file, file + ".bak"):
            with open(name, "w") as f:
                f.write("x")
        js("await K.load()")
        self.assertEqual(self.state()["sent"], {})
        self.assertTrue(os.path.exists(file + ".damaged"))
        self.send(x)
        self.assertEqual(len(self.names()), 2)
