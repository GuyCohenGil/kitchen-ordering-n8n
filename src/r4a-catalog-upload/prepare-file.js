// one file per loop round: type, size, PDF pages, base64 copy for the Airtable attachment
const item = $input.first();
const bin = item.binary && item.binary.data;
const name = String(item.json.fileName || (bin && bin.fileName) || 'file');
const buf = bin ? await this.helpers.getBinaryDataBuffer(0, 'data') : Buffer.alloc(0);
const ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
const BY_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
let mime = String((bin && bin.mimeType) || '').toLowerCase().split(';')[0].trim();
if (!mime || mime === 'application/octet-stream') mime = BY_EXT[ext] || mime;
if (bin) bin.mimeType = mime; // files from a ZIP often come without a type
const isPdf = mime === 'application/pdf';
const isImage = /^image\/(jpeg|png|webp|gif)$/.test(mime);
const IMG_MAX = Math.floor(3.7 * 1024 * 1024); // Claude image limit and Airtable upload limit
const PDF_MAX = 30 * 1024 * 1024;
const mb = n => Math.round(n / 1048576 * 10) / 10;
const pages = isPdf ? (buf.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length : null;
let reason = '';
if (!isPdf && !isImage) reason = 'סוג קובץ לא נתמך (' + (ext || mime || '?') + '). רק תמונה, PDF או ZIP.';
else if (isImage && buf.length > IMG_MAX) reason = 'התמונה גדולה מדי (' + mb(buf.length) + 'MB). לצלם שוב קטן יותר.';
else if (isPdf && buf.length > PDF_MAX) reason = 'ה-PDF גדול מדי (' + mb(buf.length) + 'MB). לפצל לקבצים קטנים יותר.';
else if (isPdf && pages > 20) reason = 'PDF של ' + pages + ' עמודים. לפצל לקבצים קטנים יותר (עד 20 עמודים).';
const attachable = (isPdf || isImage) && buf.length <= IMG_MAX;
return [{
  json: { fileName: name, mimeType: mime, kind: isPdf ? 'pdf' : (isImage ? 'image' : 'other'), sizeBytes: buf.length, pages,
    readable: !reason, reason, attachable, fileB64: attachable ? buf.toString('base64') : '' },
  binary: bin ? { data: bin } : {},
}];
