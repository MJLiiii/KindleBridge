"""Annotated copies on their way from the cloud drive to Zotero."""

import os
import shutil

import pymupdf

from base import ZoteroTest
from harness import DRIVE, RUN, annotate, js, pdf


class ReceiveTest(ZoteroTest):
    def test_round_trip(self):
        x = self.paper()
        before = open(x["path"], "rb").read()
        self.send(x)
        f = DRIVE + "/Kindle/" + self.names()[0]
        shutil.copy(x["path"], f)
        os.utime(f, (1.7e9,) * 2)
        self.receive()
        self.assertIn("Same as the original", self.log())
        self.assertEqual(self.kids(x["p"]), [])
        annotate(x["path"], f, age=100)
        self.receive()
        self.receive()
        k = self.kids(x["p"])
        self.assertEqual(len(k), 1, self.log())
        self.assertEqual(k[0]["tags"], ["from-kindle"])
        self.assertEqual(open(k[0]["path"], "rb").read(), open(f, "rb").read())
        self.assertEqual(open(x["path"], "rb").read(), before)
        annotate(x["path"], f, (2, 5), age=30)
        self.receive()
        k2 = self.kids(x["p"])
        self.assertEqual([q["k"] for q in k2], [k[0]["k"]])
        self.assertEqual(open(k2[0]["path"], "rb").read(), open(f, "rb").read())
        annotate(x["path"], DRIVE + "/Kindle/late " + self.names()[0], (9,), age=9999)
        self.receive()
        self.assertIn("Older than", self.log())
        open(k2[0]["path"], "ab").write(b"\n")
        annotate(x["path"], f, (2, 5, 7), age=10)
        self.receive()
        self.assertEqual(len(self.kids(x["p"])), 2)

    def test_other_names_and_strangers(self):
        x = self.paper("A", 1)
        y = self.paper("B", 2, parent=False)
        self.send(x, y)
        n = [q for q in self.names() if x["k"] in q][0]
        os.makedirs(DRIVE + "/Kindle Scribe/sub")
        os.makedirs(DRIVE + "/Kindle Inbox")
        annotate(x["path"], DRIVE + "/Kindle Scribe/sub/" + n.replace(" ", "_").lower())
        annotate(y["path"], DRIVE + "/Kindle/Exported.pdf")
        pdf(DRIVE + "/Kindle/stranger.pdf", 77)
        pdf(DRIVE + "/Kindle Inbox/in.pdf", 78)
        os.utime(DRIVE + "/Kindle/stranger.pdf", (1.7e9,) * 2)
        self.receive()
        self.receive()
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
        self.send(x, y)
        annotate(x["path"], DRIVE + "/Kindle/Exported.pdf")
        self.receive()
        self.assertEqual(len(self.kids(x["p"])) + len(self.kids(y["p"])), 1, self.log())

    def test_versions_are_not_mixed_up(self):
        x = self.paper("V1", 1)
        y = self.paper("V2", 2)
        d = pymupdf.open(x["path"])
        [d[0].insert_text((72, 700 + i * 12), " ".join("extra%d%d" % (i, j) for j in range(8)), fontsize=9) for i in range(5)]
        d.save(RUN + "/v.pdf")
        shutil.copy(RUN + "/v.pdf", y["path"])
        self.send(x, y)
        annotate(x["path"], DRIVE + "/Kindle/Exported.pdf")
        self.receive()
        self.assertEqual(self.kids(x["p"]) + self.kids(y["p"]), [])
        self.assertIn("left alone", self.log())

    def test_partial_file(self):
        x = self.paper()
        self.send(x)
        f = DRIVE + "/Kindle/" + self.names()[0]
        annotate(x["path"], f)
        b = open(f, "rb").read()
        open(f, "wb").write(b[: len(b) // 2])
        os.utime(f, (1.7e9,) * 2)
        self.receive()
        self.assertIn("Still arriving", self.log())
        self.assertEqual(self.kids(x["p"]), [])
        open(f, "wb").write(b)
        self.receive()
        self.assertEqual(len(self.kids(x["p"])), 1)

    def test_test_page(self):
        js("await K.sendTest()")
        self.assertEqual(self.names(), ["KindleBridge test page.pdf"])
        b = js("return Array.from(K._testPage())")
        d = pymupdf.open(stream=bytes(b))
        self.assertIn("Highlight this sentence", d[0].get_text())
        d.save(DRIVE + "/Kindle/KindleBridge test page.pdf")
        os.utime(DRIVE + "/Kindle/KindleBridge test page.pdf", (1.7e9,) * 2)
        self.receive()
        self.assertIn("Both directions work", self.log())

    def test_notes_on_a_paper_that_was_sent_again(self):
        """The Kindle copy was deleted and the paper sent again. The earlier notes must survive."""
        x = self.paper()
        self.send(x)
        export = DRIVE + "/Kindle/" + self.names()[0]
        annotate(x["path"], export, (2, 3), age=100)
        self.receive()
        first = self.kids(x["p"])[0]
        notes = open(first["path"], "rb").read()
        self.send(x)
        self.receive()
        self.assertEqual(len(self.kids(x["p"])), 1)
        annotate(x["path"], export, (9,), age=20)
        self.receive()
        copies = self.kids(x["p"])
        self.assertEqual(len(copies), 2)
        self.assertEqual(open(first["path"], "rb").read(), notes)

    def test_annotated_copy_can_be_sent(self):
        x = self.paper()
        self.send(x)
        annotate(x["path"], DRIVE + "/Kindle/" + self.names()[0])
        self.receive()
        copy = self.kids(x["p"])[0]
        self.send({"p": None, "k": copy["k"]})
        self.assertIn(copy["k"], self.names()[1])
        self.send(x)
        self.assertIn(x["k"], self.names()[2])  # the paper itself is still the original

    def test_nothing_sent_means_nothing_is_read(self):
        js("K._looked = 0; K._folders = K.exportFolders; K.exportFolders = async () => { K._looked++; return []; }")
        self.receive()
        js("await K.receive({ asked: true })")
        self.assertEqual((js("return K._looked"), self.popup()), (0, "Nothing has been sent to your Kindle yet."))
        js("K.exportFolders = K._folders")

    def test_asked_and_nothing_new(self):
        self.send(self.paper())
        js("await K.receive({ asked: true })")
        self.assertEqual(self.popup(), "No new annotated copies.")

    def test_folder_and_file_names_of_different_kindles(self):
        """Seen on a real Kindle Scribe Colorsoft: the folder "Kindle Scribe" and " - Kindle" after the name."""
        for i, folder in enumerate(["Kindle Scribe", "My kindle", "Documents/Amazon Kindle"]):
            x = self.paper(f"Paper {i}", i + 1)
            self.send(x)
            os.makedirs(f"{DRIVE}/{folder}", exist_ok=True)
            annotate(x["path"], f"{DRIVE}/{folder}/{self.names()[-1][:-4]} - Kindle.pdf")
            self.receive()
            self.assertEqual(len(self.kids(x["p"])), 1, folder)
