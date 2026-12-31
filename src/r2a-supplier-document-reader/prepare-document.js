// Takes the file from the form or from R1a (WhatsApp), keeps it as binary 'data'
// and adds a base64 copy for the Airtable attachment upload.
const item = $input.first();
const keys = Object.keys(item.binary || {});
if (!keys.length) throw new Error('No file received');
const key = keys[0];
const bin = item.binary[key];
const buf = await this.helpers.getBinaryDataBuffer(0, key);
const j = item.json || {};
// WhatsApp media can arrive as application/octet-stream: use the type Meta reported
const rawMime = String(bin.mimeType || '').toLowerCase();
const mime = (rawMime && rawMime !== 'application/octet-stream' ? rawMime : String(j.mimeType || rawMime)).toLowerCase().split(';')[0].trim();
const isPdf = mime === 'application/pdf';
const isImage = /^image\/(jpeg|png|webp|gif)$/.test(mime);
if (mime !== rawMime) bin.mimeType = mime;
const fromForm = j.submittedAt !== undefined || j.formMode !== undefined;
const user = j.user || {};
const MAX = Math.floor(3.7 * 1024 * 1024); // Claude image limit and Airtable upload limit (5MB after base64)
return [{
  json: {
    source: j.source || (fromForm ? 'Upload' : 'WhatsApp'),
    restaurant: String(j.restaurant || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40),
    sentBy: String(j.sentBy || user.firstName || (fromForm ? 'טופס העלאה' : '')).slice(0, 80),
    caption: String(j.caption || '').trim().slice(0, 500), // R2d: WhatsApp caption ("חסר ארגז..."), applied by the model
    receivedAt: j.receivedAt || new Date().toISOString(),
    fileName: String(j.fileName || bin.fileName || ('document.' + (isPdf ? 'pdf' : 'jpg'))).slice(0, 120),
    mimeType: mime,
    kind: isPdf ? 'pdf' : (isImage ? 'image' : 'other'),
    sizeBytes: buf.length,
    tooBig: buf.length > MAX,
    fileB64: buf.toString('base64'),
  },
  binary: { data: bin },
}];
