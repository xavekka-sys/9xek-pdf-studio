// Creates the sample PDFs in /samples that the tests use.  Run: node tools/make-samples.js
const fs = require('fs');
const path = require('path');
const { PDFDocument, StandardFonts, rgb, degrees, PDFName, PDFString } = require('@cantoo/pdf-lib');

const out = path.join(__dirname, '..', 'samples');
fs.mkdirSync(out, { recursive: true });

async function sample() {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  doc.setTitle('9XEK sample document'); doc.setAuthor('9XEK'); doc.setSubject('Test file'); doc.setKeywords(['sample', 'test']);

  // page 1: text
  let p = doc.addPage([595.28, 841.89]);
  p.drawText('Quarterly Operations Report', { x: 56, y: 770, size: 24, font: bold, color: rgb(0.1, 0.1, 0.3) });
  p.drawText('Prepared for the regional office', { x: 56, y: 744, size: 12, font: times, color: rgb(0.3, 0.3, 0.3) });
  const para = [
    'This sample file is used to test the editor. It contains ordinary text that can be',
    'searched, selected, highlighted and redacted. The reference number is INV-2026-00417',
    'and the contact address is accounts@example.com. Call 555-0142 for questions.',
    '',
    'Confidential figures appear on page two. The word confidential is repeated here so',
    'that search finds more than one match: confidential, Confidential, CONFIDENTIAL.',
  ];
  para.forEach((t, i) => p.drawText(t, { x: 56, y: 700 - i * 18, size: 12, font: helv }));
  p.drawRectangle({ x: 56, y: 480, width: 200, height: 80, color: rgb(0.85, 0.92, 1), borderColor: rgb(0.2, 0.4, 0.8), borderWidth: 1 });
  p.drawText('Blue box', { x: 70, y: 515, size: 14, font: bold, color: rgb(0.1, 0.2, 0.6) });
  p.drawText('Visit the project page', { x: 56, y: 440, size: 12, font: helv, color: rgb(0, 0.2, 0.8) });
  const link = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [56, 436, 180, 452], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of('https://example.com/') } }));
  p.node.set(PDFName.of('Annots'), doc.context.obj([link]));

  // page 2: table
  p = doc.addPage([595.28, 841.89]);
  p.drawText('Sales by region', { x: 56, y: 770, size: 18, font: bold });
  const rows = [['Region', 'Units', 'Revenue', 'Growth'], ['North', '1,240', '48,300.50', '4.2%'], ['South', '980', '37,120.00', '1.8%'], ['East', '1,575', '61,940.25', '7.5%'], ['West', '1,102', '43,010.75', '3.1%'], ['Total', '4,897', '190,371.50', '4.3%']];
  rows.forEach((r, i) => r.forEach((c, j) => p.drawText(c, { x: 56 + j * 120, y: 730 - i * 22, size: 12, font: i === 0 || i === rows.length - 1 ? bold : helv })));
  p.drawLine({ start: { x: 56, y: 722 }, end: { x: 520, y: 722 }, thickness: 1 });
  p.drawText('Internal use only. Do not distribute.', { x: 56, y: 560, size: 12, font: times });

  // page 3: landscape
  p = doc.addPage([841.89, 595.28]);
  p.drawText('Landscape page', { x: 56, y: 520, size: 22, font: bold });
  p.drawEllipse({ x: 420, y: 300, xScale: 160, yScale: 90, color: rgb(1, 0.93, 0.7), borderColor: rgb(0.9, 0.5, 0), borderWidth: 2 });
  p.drawText('Diagram area', { x: 375, y: 295, size: 14, font: helv });

  // page 4: stored rotated by 90
  p = doc.addPage([595.28, 841.89]);
  p.setRotation(degrees(90));
  p.drawText('This page is stored with a 90 degree rotation', { x: 56, y: 780, size: 14, font: helv });
  p.drawText('Appendix A', { x: 56, y: 740, size: 20, font: bold });

  // bookmarks
  const ctx = doc.context, pages = doc.getPages();
  const rootRef = ctx.nextRef(), refs = [ctx.nextRef(), ctx.nextRef(), ctx.nextRef()];
  const titles = ['Report', 'Sales table', 'Appendix A'], targets = [0, 1, 3];
  refs.forEach((r, i) => {
    const d = ctx.obj({ Title: PDFString.of(titles[i]), Parent: rootRef, Dest: [pages[targets[i]].ref, 'Fit'] });
    if (i > 0) d.set(PDFName.of('Prev'), refs[i - 1]);
    if (i < refs.length - 1) d.set(PDFName.of('Next'), refs[i + 1]);
    ctx.assign(r, d);
  });
  ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: refs[0], Last: refs[2], Count: 3 }));
  doc.catalog.set(PDFName.of('Outlines'), rootRef);
  fs.writeFileSync(path.join(out, 'sample.pdf'), await doc.save());
}

async function form() {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = doc.addPage([595.28, 841.89]);
  p.drawText('Registration form', { x: 56, y: 770, size: 20, font: bold });
  const f = doc.getForm();
  const lab = (t, y) => p.drawText(t, { x: 56, y, size: 11, font: helv });
  lab('Full name', 720); const name = f.createTextField('FullName'); name.addToPage(p, { x: 170, y: 712, width: 260, height: 22 });
  lab('E-mail', 685); const mail = f.createTextField('Email'); mail.setText('old@example.com'); mail.addToPage(p, { x: 170, y: 677, width: 260, height: 22 });
  lab('Comments', 650); const com = f.createTextField('Comments'); com.enableMultiline(); com.addToPage(p, { x: 170, y: 590, width: 260, height: 70 });
  lab('Newsletter', 560); const cb = f.createCheckBox('Newsletter'); cb.addToPage(p, { x: 170, y: 554, width: 16, height: 16 });
  lab('Plan', 525); const rg = f.createRadioGroup('Plan');
  rg.addOptionToPage('Basic', p, { x: 170, y: 520, width: 14, height: 14 }); p.drawText('Basic', { x: 190, y: 523, size: 10, font: helv });
  rg.addOptionToPage('Pro', p, { x: 240, y: 520, width: 14, height: 14 }); p.drawText('Pro', { x: 260, y: 523, size: 10, font: helv });
  rg.select('Basic');
  lab('Country', 490); const dd = f.createDropdown('Country'); dd.addOptions(['India', 'Germany', 'Japan', 'Brazil']); dd.select('India'); dd.addToPage(p, { x: 170, y: 482, width: 160, height: 22 });
  fs.writeFileSync(path.join(out, 'form.pdf'), await doc.save());
}

async function protectedPdf() {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([595.28, 841.89]);
  p.drawText('Secret page: the password was accepted.', { x: 56, y: 760, size: 16, font: helv });
  doc.encrypt({ userPassword: 'test1234', ownerPassword: 'owner5678', permissions: { printing: 'highResolution', copying: false } });
  fs.writeFileSync(path.join(out, 'protected.pdf'), await doc.save());
}

async function scan() {
  const png = path.join(out, 'scan-page.png');
  if (!fs.existsSync(png)) { console.log('scan-page.png missing: run tools/make-scan.py first'); return; }
  const doc = await PDFDocument.create();
  const img = await doc.embedPng(fs.readFileSync(png));
  const p = doc.addPage([595.28, 841.89]);
  p.drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
  fs.writeFileSync(path.join(out, 'scan.pdf'), await doc.save());
}

(async () => {
  await sample(); await form(); await protectedPdf(); await scan();
  for (const f of fs.readdirSync(out)) console.log(f, fs.statSync(path.join(out, f)).size);
})().catch(e => { console.error(e); process.exit(1); });
