"""Text highlighted on the Kindle becomes a note in Zotero."""

import re

import pymupdf

from base import ZoteroTest
from harness import DRIVE, js, mark


def line(x, page, number):
    return pymupdf.open(x["path"])[page].get_text().splitlines()[number]


def text(html):
    return re.sub(r"\s+", " ", re.sub("<[^>]+>", " ", html))


class HighlightsTest(ZoteroTest):
    def start(self):
        x = self.paper()
        self.send(x)
        return x, DRIVE + "/Kindle/" + self.names()[-1][:-4] + " - Kindle.pdf"

    def test_a_note_with_text_and_pages(self):
        x, export = self.start()
        mark(x["path"], export, ("highlight", 1, 5, 5), ("highlight", 0, 2, 4), ("underline", 0, 9, 9), ("ink", 0, 0, 0), ("text", 1, 9, 9))
        self.receive()
        ((key, html),) = self.notes(x)
        self.assertTrue(re.match("<div[^>]*><h1>Kindle highlights</h1>", html), html[:300])
        words = text(html)
        wanted = [" ".join(line(x, 0, n) for n in (2, 3, 4)), line(x, 0, 9), line(x, 1, 5), "Typed on the Kindle"]
        places = [words.find(w) for w in wanted]
        self.assertNotIn(-1, places, words)
        self.assertEqual(places, sorted(places))
        self.assertEqual(html.count("data-annotation"), 3)
        for page in ("p. 1", "p. 2"):
            self.assertIn(page, words)
        self.assertIn("4 highlights added to a note", self.log())
        self.receive()
        self.assertEqual(self.notes(x), [[key, html]])

    def test_a_later_export_updates_the_note(self):
        x, export = self.start()
        mark(x["path"], export, ("highlight", 1, 5, 5), age=100)
        self.receive()
        key, html = self.notes(x)[0]  # looking at it in Zotero's editor changes this much
        js("let n = Zotero.Items.getByLibraryAndKey(1, k); n.setNote(h); await n.saveTx()", k=key, h=html.replace("</p>", "</p>\n"))
        mark(x["path"], export, ("highlight", 1, 5, 5), ("highlight", 0, 3, 3), age=50)
        self.receive()
        ((_, html),) = self.notes(x)
        words = text(html)
        self.assertLess(words.index(line(x, 0, 3)), words.index(line(x, 1, 5)))
        self.assertEqual((html.count("data-annotation"), html.count("<h1>")), (2, 1))

    def test_what_someone_wrote_stays(self):
        x, export = self.start()
        mark(x["path"], export, ("highlight", 1, 5, 5), age=100)
        self.receive()
        key, html = self.notes(x)[0]
        mine = html.replace("</h1>", "</h1><p>My <b>own</b> thoughts é</p>").replace(line(x, 1, 5), "shortened")
        js("let n = Zotero.Items.getByLibraryAndKey(1, k); n.setNote(h); await n.saveTx()", k=key, h=mine)
        mark(x["path"], export, ("highlight", 1, 5, 5), ("highlight", 0, 3, 3), ("underline", 0, 7, 7), age=50)
        self.receive()
        ((_, now),) = self.notes(x)
        self.assertIn("<p>My <b>own</b> thoughts é</p>", now)
        self.assertNotIn(line(x, 1, 5), text(now))  # the shortened highlight is not added again
        self.assertEqual([text(now).count(line(x, 0, n)) for n in (3, 7)], [1, 1])
        self.assertEqual(now.count("data-citation-items"), 1)
        self.receive()
        self.assertEqual(self.notes(x), [[key, now]])

    def test_a_deleted_note_stays_away(self):
        x, export = self.start()
        mark(x["path"], export, ("highlight", 1, 5, 5), age=100)
        self.receive()
        js("let n = Zotero.Items.getByLibraryAndKey(1, k); n.deleted = true; await n.saveTx()", k=self.notes(x)[0][0])
        mark(x["path"], export, ("highlight", 1, 5, 5), ("ink", 0, 0, 0), age=50)
        self.receive()
        self.assertEqual(self.notes(x), [])
        mark(x["path"], export, ("highlight", 1, 5, 5), ("highlight", 0, 3, 3), age=20)
        self.receive()
        ((_, html),) = self.notes(x)
        self.assertEqual(html.count("data-annotation"), 1)

    def test_only_handwriting_makes_no_note(self):
        x, export = self.start()
        mark(x["path"], export, ("ink", 0, 0, 0))
        self.receive()
        self.assertEqual((len(self.kids(x["p"])), self.notes(x)), (1, []))

    def test_copies_from_before_there_were_notes(self):
        x, export = self.start()
        mark(x["path"], export, ("highlight", 0, 3, 3))
        self.receive()
        js(
            """await Zotero.Items.getByLibraryAndKey(1, n).eraseTx();
            let e = K.state.sent[k]; delete e.note; delete e.noted; delete e.notedFor; await K.save()""",
            n=self.notes(x)[0][0],
            k=x["k"],
        )
        self.receive()
        self.assertIn(line(x, 0, 3), text(self.notes(x)[0][1]))
        self.assertEqual(len(self.kids(x["p"])), 1)

    def test_pdf_without_a_paper(self):
        x = self.paper(parent=False, colls=[self.collection("Loose")])
        self.send(x)
        mark(x["path"], DRIVE + "/Kindle/" + self.names()[0], ("highlight", 0, 3, 3))
        self.receive()
        found = js("return (await Zotero.Items.getAll(1, true)).filter(i => i.isNote()).map(i => [i.getNote(), i.getCollections().length])")
        self.assertEqual(len(found), 1)
        self.assertIn(line(x, 0, 3), text(found[0][0]))
        self.assertEqual(found[0][1], 1)
