# Third-party software

9XEK PDF Studio bundles the following open-source software. Licence texts are in the `vendor/` folder next to each library, and in `node_modules/` after `npm install`.

| Component | Used for | Licence |
|---|---|---|
| PDF.js (pdfjs-dist 6.5), Mozilla Foundation | Rendering pages, text extraction, reading forms and bookmarks. Includes OpenJPEG, JBIG2 and qcms decoders, Adobe CMap files and the Foxit/Liberation substitute fonts as shipped with PDF.js. | Apache-2.0 (bundled parts: BSD-2/3-Clause, MIT, SIL OFL as noted in `vendor/pdfjs`) |
| pdf-lib (@cantoo/pdf-lib 2.11), Andrew Dillon and contributors | Writing and changing PDF files, encryption | MIT |
| fontkit (@pdf-lib/fontkit), Devon Govett | Embedding TTF/OTF fonts | MIT |
| Tesseract.js 7 and tesseract.js-core | OCR engine (WebAssembly build of Tesseract OCR) | Apache-2.0 |
| Tesseract English language data (tessdata_best, integer) | OCR for English | Apache-2.0 |
| JSZip, Stuart Knightley and contributors | ZIP, .docx and .xlsx files | MIT (dual MIT / GPL-3.0; used under MIT) |
| node-forge, Digital Bazaar | Certificate signatures: reading and writing digital ID files (.pfx), RSA signing, making self-signed IDs; loaded only on demand | BSD-3-Clause (dual BSD / GPL-2.0; used under BSD) |
| qpdf, Jay Berkenbilt (WebAssembly build @neslinesli93/qpdf-wasm) | Fast web view (linearization) | Apache-2.0 |
| Microsoft.Web.WebView2 (Windows app only) | Browser engine host | Microsoft WebView2 SDK licence (BSD-style) |

Two small corrections are applied to copies of these libraries when they are prepared for the app, both visible in the `tools/` scripts:

- `tools/vendor.js` fixes one expression in the Tesseract.js worker so that language data supplied directly is loaded under its language code.
- `tools/build-single.js` converts the PDF.js worker from a module to a classic script for the single-file edition (removes one `export` statement and replaces two `import.meta` references), because browsers do not start module workers for pages opened from disk.

Icons in the interface were drawn for this project.

"Adobe", "Acrobat" and "PDF" are trademarks of their owners. This project is not affiliated with Adobe.
