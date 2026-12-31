<h1><img src="addon/content/icon.svg" width="28" alt=""> KindleBridge</h1>

A Zotero plugin that sends tagged papers to your Kindle and brings your annotated copies back.

- Tag a paper `kindle` and it arrives on your Kindle. No cables, no jailbreak, no extra account.
- Highlight and write on a Kindle Scribe, upload the paper to your cloud drive, and the annotated copy appears under the same paper in Zotero.
- The tag shows what happened: `kindle` is waiting, `kindle-sent` is done, `kindle-failed` needs you.

![The KindleBridge settings page in Zotero](docs/settings.png)

> **Status: beta.** Every change is tested inside real copies of Zotero 10 and 11 with a stand-in mail server and simulated Kindle exports. Reports from real devices are very welcome.

## Requirements

- Zotero 10 or 11 on macOS, Windows or Linux
- An email account that offers app passwords: Gmail, iCloud, Yahoo, Fastmail, or any provider with SMTP
- To bring annotated copies back: a Kindle that can export to Google Drive or OneDrive, such as a Kindle Scribe, and that drive's app on your computer

## Install

1. Download `kindlebridge-….xpi` from the [latest release](https://github.com/MJLiiii/KindleBridge/releases/latest). In Firefox, right-click the link and choose **Save Link As**.
2. In Zotero, open **Tools > Plugins**, click the gear, choose **Install Plugin From File** and pick the file.
3. The settings page opens. Fill in your email address, an [app password](https://support.google.com/accounts/answer/185833) and your Kindle's email address.
4. On Amazon, open **Manage Your Content and Devices > Preferences > Personal Document Settings** and add your own email address to the approved list. Your Kindle's address is on the same page.
5. Click **Send Test Page**. When it is on your Kindle, tick **KindleBridge is on**.

Zotero installs new versions by itself.

## Use

### Send a paper

Add the tag `kindle` to a paper. It leaves within a few minutes while Zotero is open. The paper's first PDF is sent; to send another one, tag that PDF.

| Tag | Meaning |
| --- | --- |
| `kindle` | Waiting. It stays while you are offline, or while your mail service refuses for now. |
| `kindle-sent` | Sent. |
| `kindle-failed` | It can't be sent, or may not have arrived. The settings page says why. |

- **Send it again:** add `kindle` again, or right-click the paper and choose **Send to Kindle**.
- **No PDF yet:** Zotero's Find Full Text looks for one. If there is none, add the PDF whenever you have it and the paper is sent then.
- **Same paper twice in your library:** if a paper with the same DOI, or the same title and first author, was sent before, you are asked first.
- **Everything, automatically:** tick **Also send every paper I add from now on**.

### Bring it back

On the Kindle, tap **Share**, choose your cloud drive, and tap **Upload**. The copy appears under the paper as "Kindle annotated" with the tag `from-kindle`. A later upload of the same paper replaces it. Your original PDF is never changed.

### Limits

- More than 20 papers at once wait until you confirm in the settings.
- PDFs over 18 MB are too big for email. They go to a `Kindle Inbox` folder in your cloud drive, and you import them on the Kindle.
- Papers can't be put into Kindle collections, because Amazon offers no way to do that. Titles start with the Zotero collection instead, so papers from one collection sort together.
- Papers in group libraries are not sent.

## Privacy

Your papers go from your computer to your own mail service and from there to Amazon. KindleBridge has no server and collects nothing. See [Privacy](docs/PRIVACY.md).

## Help and contributing

[Report a problem](https://github.com/MJLiiii/KindleBridge/issues/new/choose), read the [change list](CHANGELOG.md), or see [how to work on the code](CONTRIBUTING.md). Report security problems [privately](SECURITY.md).

## Licence

[MIT](LICENSE). KindleBridge is an independent project. It is not made, endorsed or sponsored by Amazon or Zotero. Kindle is a trademark of Amazon.com, Inc. or its affiliates.
