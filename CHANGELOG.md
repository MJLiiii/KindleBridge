# Changes

Versions follow [Semantic Versioning](https://semver.org).

## 0.10.1

- Annotated copies are found in every cloud drive folder with "Kindle" in its name, not only when the name starts with it.

## 0.10.0

KindleBridge is simpler: it sends what you choose, when you choose it.

- Select papers, right-click, and choose **Send to Kindle**. A paper can be sent as often as you like.
- Sending by tag, result tags, automatic sending, the search for missing PDFs and the question about duplicates are gone. Tags that are already in your library stay as they are.
- After you send a paper again, notes on the new copy are added next to the earlier annotated copy and don't replace it.
- Moving over from the earlier plugin "Kindle Sync" is gone.

## 0.9.1

The first version named KindleBridge.

- The tag shows the result: `kindle` becomes `kindle-sent` or `kindle-failed`.
- Add `kindle` again to send a paper again.
- If a tagged paper has no PDF, Zotero looks for one, and the paper is sent once there is one.
- You are asked before a paper with the same DOI, or the same title and first author, is sent a second time.
- Settings and the list of sent papers move over from the earlier plugin "Kindle Sync", which is then removed. Papers it sent are not sent again.
