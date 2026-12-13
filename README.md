# 9XEK PDF Studio

A PDF editor that runs entirely on your own computer. It comes in two forms built from the same code:

| Edition | File | How to start it |
|---|---|---|
| Windows app | `9XEK-PDF-Studio.exe` (77 MB) | Double-click. No installation, no .NET needed. Uses the WebView2 runtime that ships with Windows 11 (and most Windows 10 PCs). |
| Single HTML file | `9XEK-PDF-Studio.html` (18.6 MB) | Double-click to open it in Edge or Chrome. Works offline. |
| Web folder | `index.html` + `css/`, `js/`, `vendor/` | Serve the folder from any web server, e.g. `http://localhost/9xek-pdf/` (run `npm install` and `npm run vendor` first to fetch the libraries). |

## Download

The exe and the single HTML file are on the [Releases page](https://github.com/xavekka-sys/9xek-pdf-studio/releases). They are built by GitHub Actions from the source at the release tag and tested on that machine (see `.github/workflows/release.yml`), not uploaded by hand.

- The exe is not code-signed, so Windows SmartScreen will warn about an unknown publisher.
- Most checks described below were run on the author's copy built from the same source. The build machine runs the app's self-test and the Windows app test on the files it publishes; the release notes say how that went.

Nothing is uploaded: files are read, changed and saved inside the browser engine on your machine. The only time the app goes online is if you pick an OCR language other than English (its data is downloaded once from the public Tesseract data server).

9XEK PDF Studio is an independent project. It is not made by, affiliated with or endorsed by Adobe, and it is not a copy of Acrobat: it covers the everyday work people use Acrobat Pro for, with the limits listed below.

![The Windows app](docs/app-windows.png)

## What it does

**View** – continuous scrolling, zoom, fit width/page, page thumbnails, bookmarks, text search with match count, text selection and copy, links, read aloud, light and dark theme, print.

**Edit** – add text (three built-in font families, any TTF/OTF file, or a system font, embedded on save), change existing text, add pictures, links to web pages or pages, rectangles, ellipses, lines, arrows, whiteout, crop pages, watermark (text or picture), page background, header and footer, page numbers, Bates numbers.

**Comment** – highlight, underline, strikethrough and squiggly on selected text, area highlight for scans, sticky notes, freehand drawing, shapes, stamps (ready-made and custom), distance measuring, a comments list with export. Comments are saved as real PDF annotations that other PDF programs list and can remove.

**Fill & Sign** – fill in existing form fields, type anywhere, ticks/crosses/dots, today's date, signature (drawn, typed or from a photo; can be kept on this computer for next time), certificate-based digital signature (see below), flatten.

**Forms** – create text fields, text areas, check boxes, radio buttons and dropdowns; export the answers as JSON; flatten a form.

**Pages** – drag to reorder, rotate, delete, duplicate, extract, insert blank pages, insert/merge PDFs, images and text files, split (every N pages, by ranges, one per page, at bookmarks), reverse.

**Protect** – AES-256 password encryption with permissions, open password-protected files, redaction (by hand, from selected text, or find-and-mark for words, e-mail addresses, phone numbers, numbers, dates, regular expressions), remove hidden information, flatten.

**Convert** – pages to PNG/JPEG, text, Word (.docx), Excel (.xlsx), HTML; OCR for scanned pages; reduce file size; compare two PDFs; combine files; save for fast web view.

Undo/redo covers edits, page operations and "apply" actions such as redaction and OCR. Typing into form fields is not an undo step.

## Digital signatures with a certificate (new in 1.1)

*Fill & Sign → Certificate sign*, or *Protect → Certificate sign*.

- **Your digital ID** is a `.pfx` or `.p12` file with its password. RSA keys and elliptic-curve keys (P-256, P-384, P-521) work, with or without the issuer's certificates in the file. The file and password stay on your computer; only the certificate goes into the PDF. The app does not store the ID: it is kept in memory until you close the app.
- **No digital ID yet?** *Create a new digital ID* makes a self-signed one (RSA 2048 or 3072) and saves it as a `.pfx` file. Readers show a self-signed signer as "not verified" until they are told to trust that certificate; for signatures that are trusted automatically you need a digital ID from a certificate authority.
- **Visible or invisible.** For a visible signature you drag a box on the page; it shows the signer's name (or your saved hand-drawn signature), the date, and the reason and location if you gave them.
- **Standard or PAdES** format, SHA-256. Optionally **certify** the document: no changes allowed, form filling only, or form filling and comments.
- **The document is not rewritten when it does not have to be.** If you have not changed anything since opening the file, the signature is appended to it, so the original bytes, and any signatures already in it, stay exactly as they were. That is how a second person signs after the first. If you edited the document first (or it is password-protected), the whole file is written anew and then signed.
- **Signatures panel** (left bar): lists every signature in the open file and checks it: is the document unchanged since signing, does the signature fit the certificate inside it, is that certificate itself intact, who signed, when, and with which certificate. Click a visible signature on the page for the same details. The signer's certificate can be saved as a `.cer` file.
- **Saving a signed document:** unchanged, it is copied byte for byte. If you changed it, the app asks first and then saves the copy without the signatures, because no change can keep them valid.

![Signatures panel in the Windows app](docs/app-signatures.png)

## How it compares with Acrobat Pro: the honest list

Works differently from Acrobat:

- **Editing existing text** covers the old text with a box in the paper colour and types the new text on top, matching size, colour and font family. It does not reflow the paragraph, and the old words stay in the file underneath the cover. To remove words for good, use Redact.
- **Redaction** rebuilds each affected page as a picture with the marked areas filled in. That reliably removes what was underneath, but the page then has no selectable text until you run OCR on it, and its links, comments and form fields are removed.
- **Word and Excel export** rebuild the text from its position on the page. Simple pages and tables convert well; multi-column layouts, pictures and scans need tidying. Word can alternatively get each page as an exact picture.
- **Digital signatures** use a digital ID from a file only. Certificates in the Windows certificate store, on USB tokens or on smart cards (where the key cannot be exported to a file) cannot be used.
- **Signature checking is limited to the file itself.** The app does not decide whether the signer's certificate comes from an authority you trust, and it does not check whether the certificate was revoked. It reports that content was added after a signature, but does not judge whether that addition was allowed. Very old signature formats are listed but not checked.
- **The signing time is your computer's clock.** There is no timestamp from a time-stamping authority and no long-term validation data.
- **After signing, this app cannot add anything and keep the signature**, except another signature. Filling in a form or adding a comment to a signed file and saving it drops the signatures (the app asks first).
- **A new signature always gets a new signature field.** Signing into an empty signature box that a form already has is not supported.
- **Hand signatures** (Fill & Sign → Signature) are still just a picture of your signature.
- **OCR** adds a searchable text layer for languages written in Western letters only (English is built in).
- **Built-in fonts** only contain Western characters. For other scripts choose a system font or load a font file; the app warns when characters would be lost.
- **Printing** sends pages to the printer as images.

Not included: signing with tokens or smart cards, trusted timestamps, sending documents for e-signature, cloud storage and shared review, AI assistant, PDF/A, PDF/X and preflight, accessibility tagging, JavaScript and calculated form fields, PowerPoint export, editing embedded images, 3D and media, batch actions.

## What was tested, and how

All of this was run on Windows 11 on 13 December 2026.

| Check | Result |
|---|---|
| In-page test suite (`tests/run.js`), run in headless Microsoft Edge: opens the samples, uses each feature, saves, and reads the saved PDF back | 24 of 24 passed |
| Extra checks (`tests/extra-checks.js`): print preparation, attachments, side panels, deleting a comment already saved in a file (and undoing it), form preview and JSON export, document properties | 6 of 6 passed |
| Output read by independent software: MuPDF (annotations, form fields and values, links, AES-256 password, permissions, redaction, OCR text position), python-docx, openpyxl | all read correctly; MuPDF renders the comments, stamp, fields and added text in the right places |
| Windows app, published exe (`tests/host-test.js`): open a file from the command line, render, save back to the same file, refuse files the user did not pick, list and embed a system font, OCR, make a digital ID, sign, write the signed file | 15 of 15 passed |
| Single HTML file opened from disk (`file://`) in headless Edge, built-in self-test: edit, save, read back, password, OCR, ZIP, certificate signature, fast web view | 7 of 7 passed |
| By hand with mouse and keyboard in a browser: drawing, typing and moving text, highlighting selected text, form filling, typed signature, stamp, page organiser, comments panel, light/dark theme | worked |
| Release build 1.1.0 on GitHub's own Windows machine (a second computer, WebView2 runtime 158): the two downloadable files, built there from the source | single HTML file 7 of 7, Windows app 15 of 15 |

Certificate signatures (version 1.1, same day):

| Check | Result |
|---|---|
| Signing suite (`tests/sign-tests.js`) in headless Edge: make a digital ID; open `.pfx` files made by OpenSSL (RSA 2048 in the current and the older 3DES file format, ECDSA P-256, RSA 3072 with issuer and root); sign appended and rewritten; visible signature on a rotated page; filled form with a hand-signature picture; second and fourth signatures; a file written by MuPDF with the older cross-reference table; a fast-web-view file; P-384, P-521 and RSA 4096 keys; certify "no changes" in PAdES; password-protected file; the dialog with a wrong and a right password; box dragged with mouse events; saving a signed file; four kinds of tampering | 15 of 15 passed |
| **OpenSSL 3.5** (`tools/check-signed.mjs`): every signature in the 14 files the suite made, plus the file signed inside the exe; each must be accepted against the test certificates and refused after one changed bit | 21 of 21 signatures accepted, all 21 changed copies refused |
| **pyHanko 0.38** (`tools/check-signed.py`), a separate PDF signing library: file unchanged, signature fits, signer chains to the test roots, coverage of the file, later additions classified, certification rules | 21 of 21 signatures passed, including the password-protected file and the one signed inside the exe |
| **Windows cryptography** (.NET `SignedCms`, `tools/check-signed.ps1`) on the suite's signatures | 20 of 20 accepted, changed copies refused |
| The other direction: a file signed three times by pyHanko (RSA with SHA-384, ECDSA in PAdES format, RSA-PSS) read by the app | all three reported valid; one changed byte makes all three invalid; the app then added a fourth signature and pyHanko still accepts all four |
| Visible signature drawn by MuPDF | in the right place and upright, also on the rotated page (`docs/signed-in-mupdf.png`) |
| By hand in a browser: create a digital ID in the dialog, drag the signature box with the mouse, read the Signatures panel, click a signature on the page for its details, edit the signed file and see the question before saving | worked |

17 of the 20 signatures in the suite's files were made by the app and 3 by pyHanko. All test certificates are throw-away identities in `samples/certs` (made by `tools/make-certs.sh`); none is issued by a real authority.

Not tested: Firefox and Safari; opening the results in Adobe Acrobat or Microsoft Office themselves; the native Open and Save dialogs being clicked by a person (the code path behind them was tested); an actual printout (the page images are prepared and the print dialog is called, checked with a stand-in); drag-and-drop of files and of pages with a real mouse; drawn and photographed signatures; OCR languages other than English; very large files; the exe on a Windows 10 PC or one without the WebView2 runtime.

Not tested for certificate signatures: how Adobe Acrobat or Reader displays and validates them (no copy was available here; OpenSSL, pyHanko, Windows and MuPDF stood in); a digital ID issued by a real certificate authority; a `.pfx` exported from the Windows certificate store (the same file formats were tested, written by OpenSSL); other elliptic curves than P-256, P-384 and P-521 (they are refused with a message); choosing the `.pfx` through the native file dialog (the code behind it ran with a stand-in); importing an ID made by the app into Windows or Acrobat (OpenSSL opened it).

Problems found and fixed during testing: page reordering used a library call that deleted the page; leftover encryption records after unlocking a file; an OCR library bug (patched in `tools/vendor.js`); a system font that could not be subsetted (now embedded in full, with a notice); worker threads that browsers refuse to start for pages opened from disk. In 1.1: the first version of the signature check did not notice a certificate altered inside a signature (it now checks the certificate against the hash the signature carries and against its issuer); names with non-Western letters came out as "?" in the visible signature (such text is now drawn as a picture with the computer's fonts); a browser kept using an old copy of a script after an update (the page now asks for its scripts by version).

## Build it yourself

Needs Node.js 18+ and, for the exe, the .NET 8 SDK.

```
npm install            # fetch the libraries
npm run vendor         # copy them into /vendor
npm run single         # build dist/9XEK-PDF-Studio.html
dotnet publish host/PdfStudio.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o dist/win
```

Run the checks:

```
node tools/make-samples.js                                  # sample PDFs
node tools/headless-check.mjs dist/9XEK-PDF-Studio.html     # self-test of the single file
node tools/headless-check.mjs http://localhost/9xek-pdf/index.html
node tools/inspect.mjs some.pdf                             # what an independent reader sees in a PDF
```

The full suite, in headless Edge (PowerShell):

```
$env:EVAL_FILE="tests/run-all.js"; node tools/headless-check.mjs http://localhost/9xek-pdf/index.html
$env:EVAL_FILE="tests/extra-checks.js"; node tools/headless-check.mjs http://localhost/9xek-pdf/index.html
```

Or open `index.html` from a web server, load `tests/run.js` in the browser console and run `await PSTest.run()`.

The certificate-signature checks need the test digital IDs. Their private keys are deliberately not in the repository: make a set first with `bash tools/make-certs.sh` (Git Bash). Then, in PowerShell (the second and third steps use other programs to check what the app signed):

```
$env:EVAL_FILE="tests/run-sign.js"; $env:OUT_FILE="sign-result.json"; node tools/headless-check.mjs http://localhost/9xek-pdf/
node tools/check-signed.mjs --from sign-result.json --keep sign-parts      # OpenSSL (comes with Git for Windows)
powershell -File tools\check-signed.ps1 sign-parts                          # Windows cryptography
python tools/check-signed.py check --trust samples/certs/test-rsa.pem,samples/certs/test-ec.pem,samples/certs/test-root.pem sign-result-files/signed-twice.pdf    # pyHanko: pip install pyhanko
node tools/check-signed.mjs --trust none any-signed.pdf                     # any signed PDF: is each signature intact?
```

`bash tools/make-certs.sh` makes a fresh set of test digital IDs (then run the next command too, because the pyHanko sample is signed with them), `python tools/check-signed.py make samples/sample.pdf` the file signed by pyHanko, and `python tools/make-other-sample.py` the sample written by MuPDF.

After changing the app, raise the version in `js/core.js` and in the `?v=` tags of `index.html`, so browsers fetch the new scripts.

## How it is put together

- `js/doc.js` – the document is a list of virtual pages pointing at source PDFs; edits stay as objects on top until saving, so page moves and undo are instant.
- `js/view.js` – rendering with PDF.js, text layer, form fields, search.
- `js/objects.js`, `js/tools.js` – the things you draw and the mouse/keyboard handling.
- `js/save.js` – writes the result with pdf-lib: keeps the original file's forms, bookmarks and metadata, reorders pages, adds annotations with appearance streams, fields, links, bookmarks, encryption.
- `js/pages.js`, `js/features.js`, `js/convert.js`, `js/secure.js`, `js/ui.js` – page organiser, stamps/signatures/watermarks, export/OCR/compare/compress, redaction/passwords/cleaning, and the interface.
- `js/sign.js` – certificate signatures: reads `.pfx` files (node-forge), builds the signature itself (CMS, written here), signs with node-forge (RSA) or the browser's own cryptography (elliptic curve), and checks existing signatures. `js/save.js` adds the signature field with an empty space, either by appending to the original file or in a full rewrite; `sign.js` then hashes the file around that space and writes the signature into it.
- `host/` – the Windows app: a .NET 8 WPF window with WebView2. The web files are embedded in the exe and served from memory; a small bridge adds file dialogs, saving in place and system fonts. It only reads or writes files the user picked.

## Licences

The app's own code is MIT licensed (see `LICENSE`). It bundles open-source libraries listed in `THIRD-PARTY-NOTICES.md`.
