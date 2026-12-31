# Working on KindleBridge

## Layout

| Path | What |
| --- | --- |
| `addon/bootstrap.js` | Starts and stops the plugin, adds menus and the settings page |
| `addon/content/core.js` | Settings, history, timing, messages |
| `addon/content/send.js`, `mail.js` | Sending the papers that were chosen, and the mail client |
| `addon/content/receive.js` | Annotated copies from the cloud drive, and notes of their highlights |
| `addon/content/prefs.*` | The settings page |
| `tests/` | Tests that drive a real Zotero |
| `site/` | The website, plain HTML and CSS |

## Build and test

```sh
npm install
npm run lint
npm run build                          # build/kindlebridge-VERSION.xpi

pip install -r tests/requirements.txt
npm test                               # Zotero 11
npm test -- --zotero 10.0.10
npm test -- password                   # tests with "password" in their name
```

The tests need Linux with `xvfb`, `openssl` and `zip`. They download Zotero, start it with an empty profile, and talk to a stand-in mail server on this computer. They never touch your own Zotero, and no mail leaves the machine. On other systems, push a branch and let GitHub run them.

To try a build by hand, use a [separate Zotero profile](https://www.zotero.org/support/kb/multiple_profiles).

## Rules that must hold

1. **Send only what the person chose, only when they choose it.** Nothing is sent by itself, later or a second time. What was sent before never stops a new send.
2. **Never change or delete an original.** Only a copy or note that KindleBridge itself added may be replaced, and only if nobody changed it since.
3. **One bad paper, or one direction that fails, must not stop the rest.**
4. **Never send a password over a connection that isn't encrypted and verified**, and never write it to a log.

A change to one of these needs a test.

## Website

`npm run site` puts the website together in `build/site`. To look at it, run `python3 -m http.server -d build/site` and open http://localhost:8000. A push to `main` that changes the website publishes it. When the plugin's features, limits or setup change, change `site/index.html` along with the README.

## Release

1. Set the version in `addon/manifest.json` and describe the changes in `CHANGELOG.md`.
2. Push a tag such as `v1.0.0`. GitHub runs the tests, builds the plugin, and publishes the release with the file that tells Zotero about updates.
