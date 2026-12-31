# Changes

Versions follow [Semantic Versioning](https://semver.org).

## 0.9.0

The first version named KindleBridge.

- The tag shows the result: `kindle` becomes `kindle-sent` or `kindle-failed`.
- Add `kindle` again to send a paper again.
- If a tagged paper has no PDF, Zotero looks for one, and the paper is sent once there is one.
- You are asked before a paper with the same DOI, or the same title and first author, is sent a second time.
- Settings and the list of sent papers move over from the earlier plugin "Kindle Sync" and from the stand-alone script. Papers they sent are not sent again. If you had Kindle Sync, it is removed.
