// encrypted fixtures via @cantoo/pdf-lib encrypt() (from fx/a4-portrait.pdf)
import * as cantoo from '@cantoo/pdf-lib';
import fs from 'node:fs';
for (const [name, opts] of [['enc-owner-cantoo.pdf', { ownerPassword: 'owner-pw', permissions: { printing: 'highResolution', copying: false, modifying: false } }],
  ['enc-user-cantoo.pdf', { userPassword: 'user-pw', ownerPassword: 'owner-pw', permissions: {} }]]) {
  try {
    const d = await cantoo.PDFDocument.load(fs.readFileSync('fx/a4-portrait.pdf'));
    d.encrypt(opts);
    const b = await d.save(); fs.writeFileSync('fx/' + name, b); console.log(name, b.length);
  } catch (e) { console.log(name, 'FAILED', e.message); }
}
