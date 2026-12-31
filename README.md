<h1><img src="addon/content/icon.svg" width="28" alt=""> KindleBridge</h1>

A Zotero plugin that sends papers to your Kindle and brings your annotated copies and highlights back.

- Right-click a paper, choose **Send to Kindle**, and it arrives on your Kindle. No cables, no jailbreak, no extra account.
- Highlight and write on a Kindle Scribe, upload the paper to your cloud drive, and the annotated copy appears under the same paper in Zotero.
- The text you highlighted becomes a Zotero note with page numbers, ready to search, copy and cite.

![The KindleBridge settings page in Zotero](docs/settings.png)

> **Status: beta.** Every change is tested inside real copies of Zotero 10 and 11 with a stand-in mail server and simulated Kindle exports. Sending and getting annotated copies back is confirmed on a Kindle Scribe Colorsoft with Google Drive. Reports from other devices are very welcome.

## Requirements

- Zotero 10 or 11 on macOS, Windows or Linux
- An email account that offers app passwords: Gmail, iCloud, Yahoo, Fastmail, or any provider with SMTP
- To bring annotated copies back: a Kindle that can export to Google Drive or OneDrive, such as a Kindle Scribe, and that drive's app on your computer

## Install

1. Download `kindlebridge-….xpi` from the [latest release](https://github.com/MJLiiii/KindleBridge/releases/latest). In Firefox, right-click the link and choose **Save Link As**.
2. In Zotero, open **Tools > Plugins**, click the gear, choose **Install Plugin From File** and pick the file.
3. The settings page opens. Fill in your email address, an [app password](https://support.google.com/accounts/answer/185833) and your Kindle's email address.
4. On Amazon, open **Manage Your Content and Devices > Preferences > Personal Document Settings** and add your own email address to the approved list. Your Kindle's address is on the same page.
5. Click **Send Test Page**. When it is on your Kindle, you are ready.

Zotero installs new versions by itself.

## Use

### Send papers

Select one or more papers, right-click, and choose **Send to Kindle**. That is all: nothing is ever sent by itself, and you can send the same paper as often as you like, for example after you deleted it on the Kindle.

A paper's first PDF is sent. To send another one, right-click that PDF instead. A message tells you what was sent and what wasn't, and why.

### Bring it back

On the Kindle, tap **Share**, choose your cloud drive, and tap **Upload**. The Kindle makes a folder there, such as `Kindle` or `Kindle Scribe`, and KindleBridge looks in every folder with "Kindle" in its name. The copy appears under the paper as "Kindle annotated" with the tag `from-kindle`. A later upload of the same paper replaces it. If you send the paper again and annotate the new copy, that one is added beside the earlier one. Your original PDF is never changed.

Under the paper you also get a note called "Kindle highlights". It holds the text you highlighted or underlined, the page numbers, and links to those pages. When you upload the paper again with more highlights, the note is updated. If you wrote in the note, new highlights go to its end and nothing you wrote is changed. Handwriting stays in the annotated copy.

KindleBridge looks for new copies every five minutes while Zotero is open. To look right away, choose **Tools > KindleBridge > Get Annotated Copies**.

### Limits

- If you select more than 20 papers, you are asked once before they are sent.
- PDFs over 18 MB are too big for email. They go to a `Kindle Inbox` folder in your cloud drive, and you import them on the Kindle.
- Papers can't be put into Kindle collections, because Amazon offers no way to do that. Titles start with the Zotero collection instead, so papers from one collection sort together.
- Papers in group libraries are not sent.

## Privacy

Your papers go from your computer to your own mail service and from there to Amazon. KindleBridge has no server and collects nothing. See [Privacy](docs/PRIVACY.md).

## Help and contributing

[Report a problem](https://github.com/MJLiiii/KindleBridge/issues/new/choose), read the [change list](CHANGELOG.md), or see [how to work on the code](CONTRIBUTING.md). Report security problems [privately](SECURITY.md).

## Licence

[MIT](LICENSE). KindleBridge is an independent project. It is not made, endorsed or sponsored by Amazon or Zotero. Kindle is a trademark of Amazon.com, Inc. or its affiliates.
