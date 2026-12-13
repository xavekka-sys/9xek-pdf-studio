// Prints what is inside a PDF, read independently of the app (Node + pdf.js).
// Usage: node tools/inspect.mjs file.pdf [password]
import fs from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const [file, password] = process.argv.slice(2);
const data = new Uint8Array(fs.readFileSync(file));
const size = data.length;
const task = getDocument({ data, password, useSystemFonts: false, verbosity: 0 });
const pdf = await task.promise;
console.log('file:', file, '|', size, 'bytes |', pdf.numPages, 'pages');
const meta = await pdf.getMetadata();
console.log('producer:', meta.info.Producer, '| title:', meta.info.Title || '(none)', '| encrypted:', (await pdf.getPermissions()) !== null);
for (let i = 1; i <= pdf.numPages; i++) {
  const page = await pdf.getPage(i);
  const tc = await page.getTextContent();
  const text = tc.items.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
  const ann = (await page.getAnnotations()).map(a => a.subtype);
  console.log(`page ${i}: ${Math.round(page.view[2] - page.view[0])}x${Math.round(page.view[3] - page.view[1])} rot ${page.rotate} | annotations: ${ann.join(', ') || '-'}`);
  console.log('   text:', text.length > 700 ? text.slice(0, 700) + ' …' : text || '(no text)');
}
const outline = await pdf.getOutline();
console.log('bookmarks:', outline ? outline.map(o => o.title).join(' | ') : '(none)');
await task.destroy();
