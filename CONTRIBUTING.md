# Working on KindleBridge

## Layout

| Path | What |
| --- | --- |
| `addon/bootstrap.js` | Starts and stops the plugin, adds menus and the settings page |
| `addon/content/core.js` | Settings, history, timing, one sync at a time |
| `addon/content/papers.js` | Which papers are meant: tags, missing PDFs, duplicates |
| `addon/content/send.js`, `mail.js` | Sending, and the mail client |
| `addon/content/receive.js` | Annotated copies from the cloud drive |
| `addon/content/legacy.js` | Moving over from the earlier name, Kindle Sync |
| `addon/content/prefs.*` | The settings page |
| `tests/` | Tests that drive a real Zotero |

## Build and test

```sh
npm install
npm run lint
npm run build                          # build/kindlebridge-VERSION.xpi

pip install -r tests/requirements.txt
npm test                               # Zotero 11
npm test -- --zotero 10.0.10
npm test -- duplicate                  # tests with "duplicate" in their name
```

The tests need Linux with `xvfb`, `openssl` and `zip`. They download Zotero, start it with an empty profile, and talk to a stand-in mail server on this computer. They never touch your own Zotero, and no mail leaves the machine. On other systems, push a branch and let GitHub run them.

To try a build by hand, use a [separate Zotero profile](https://www.zotero.org/support/kb/multiple_profiles).

## Rules that must hold

1. **Never send a paper twice without being asked.** The attempt is saved before the last byte goes out. If the history can't be read, nothing is sent.
2. **Never change or delete an original.** Only a copy that KindleBridge itself added may be replaced, and only if nobody changed it since.
3. **One bad paper, or one direction that fails, must not stop the rest.**
4. **Never send a password over a connection that isn't encrypted and verified**, and never write it to a log.

A change to one of these needs a test.

## Release

1. Set the version in `addon/manifest.json` and describe the changes in `CHANGELOG.md`.
2. Push a tag such as `v1.0.0`. GitHub runs the tests, builds the plugin, and publishes the release with the file that tells Zotero about updates.
