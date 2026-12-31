# Privacy

KindleBridge has no server, no account and no analytics.

**What leaves your computer**

- The papers you choose, and their titles, go through your own mail service to your Kindle's email address. Amazon receives them and handles them under its own terms.
- If a tagged paper has no PDF, Zotero's own Find Full Text looks for one. It contacts the same sites as when you choose that command yourself.
- Zotero checks this plugin's releases on GitHub for new versions.

**What stays on your computer**

- Your app password is encrypted with a key that your operating system keeps. If your system offers no key store, Zotero asks before it is saved without encryption.
- The list of sent papers is in `kindlebridge.json` in your Zotero data folder. It holds paper titles, dates and the last 200 messages.
- Email addresses are in Zotero's own settings.

Mail is only sent over an encrypted connection with a valid certificate. The plugin reads PDFs in the Kindle folders of your cloud drive, or in the folder you choose. It puts papers that are too big for email in a `Kindle Inbox` folder there, and never changes or deletes any other file.

Zotero keeps a deleted plugin's settings. To clear the password, delete it and click **Save** in the settings page before you remove the plugin.
