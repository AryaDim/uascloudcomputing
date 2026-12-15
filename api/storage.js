/**
 * Bucket Storage - Backend API (Vercel Serverless Function + Vercel Blob)
 * ---------------------------------------------------------------------
 * Endpoint: /api/storage?action=<aksi>
 *
 * Konsep penyimpanan (mirip Amazon S3 / Google Cloud Storage):
 *   Object storage tidak punya folder asli. Bucket & folder disimulasikan
 *   dengan "prefix" pada nama object:
 *       bucket-akademik/.bucket                      -> penanda bucket
 *       bucket-akademik/Data_Nilai/.keep             -> penanda folder
 *       bucket-akademik/Data_Nilai/Nilai_UTS.xlsx    -> file
 *
 * Aksi:
 *   GET  list_buckets                         daftar bucket + jumlah file + ukuran
 *   POST create_bucket {name}                 buat bucket
 *   POST delete_bucket {name}                 hapus bucket beserta isinya
 *   GET  list          bucket, path           isi folder
 *   POST create_folder {bucket, path, name}   buat folder
 *   POST upload        bucket, path, name     upload 1 file (body = isi file mentah)
 *   POST delete_item   {bucket, path, type}   hapus file / folder
 *   GET  search        q, bucket (opsional)   cari file & folder berdasarkan nama
 */

import { put, list, del } from '@vercel/blob';

// ---------- Konfigurasi ----------
const ALLOWED_EXT = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};
// Batas body request Vercel Function = 4,5 MB, jadi maksimal 4 MB per file.
const MAX_FILE_SIZE = 4 * 1024 * 1024;
const BUCKET_MARKER = '.bucket';
const FOLDER_MARKER = '.keep';

// ---------- Helper ----------
class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(`Ukuran file melebihi ${limit / 1024 / 1024} MB.`, 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const raw = (await readBody(req, 64 * 1024)).toString('utf8');
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new HttpError('Body JSON tidak valid.');
  }
}

/** Nama bucket: 3-63 karakter, huruf kecil, angka, tanda minus (aturan mirip S3/GCS). */
const validBucket = (n) => typeof n === 'string' && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(n);

/** Nama folder/file: hanya karakter aman, bukan "." / "..", tidak diawali titik. */
const validSegment = (n) =>
  typeof n === 'string' && n.length > 0 && n.length <= 120 && !n.startsWith('.') && /^[A-Za-z0-9 _\-.()]+$/.test(n);

function checkBucket(name) {
  if (!validBucket(name)) throw new HttpError('Nama bucket tidak valid.');
  return name;
}

/** Bersihkan path relatif ("Data_Mahasiswa/2026") dan cegah path traversal. */
function cleanPath(path = '') {
  const parts = String(path).replace(/\\/g, '/').split('/').filter(Boolean);
  for (const p of parts) if (!validSegment(p)) throw new HttpError('Path tidak valid: ' + p);
  return parts.join('/');
}

const join = (...parts) => parts.filter(Boolean).join('/');
const isMarker = (pathname) => {
  const name = pathname.split('/').pop();
  return name === BUCKET_MARKER || name === FOLDER_MARKER;
};

/** Ambil semua object dengan prefix tertentu (otomatis pagination). */
async function listAll(prefix = '') {
  const blobs = [];
  let cursor;
  do {
    const r = await list({ prefix: prefix || undefined, cursor, limit: 1000 });
    blobs.push(...r.blobs);
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return blobs;
}

async function bucketExists(bucket) {
  const r = await list({ prefix: `${bucket}/`, limit: 1 });
  return r.blobs.length > 0;
}

async function requireBucket(bucket) {
  checkBucket(bucket);
  if (!(await bucketExists(bucket))) throw new HttpError('Bucket tidak ditemukan.', 404);
}

async function deletePrefix(prefix) {
  const blobs = await listAll(prefix);
  for (let i = 0; i < blobs.length; i += 500) {
    await del(blobs.slice(i, i + 500).map((b) => b.url));
  }
  return blobs.length;
}

const fileItem = (b, bucket) => {
  const rel = b.pathname.slice(bucket.length + 1);
  return {
    type: 'file',
    name: rel.split('/').pop(),
    bucket,
    path: rel,
    folder: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '',
    size: b.size,
    modified: Math.floor(new Date(b.uploadedAt).getTime() / 1000),
    url: b.url,
    downloadUrl: b.downloadUrl,
  };
};

// ---------- Aksi ----------
const actions = {
  async list_buckets() {
    const blobs = await listAll('');
    const map = new Map();
    for (const b of blobs) {
      const bucket = b.pathname.split('/')[0];
      if (!validBucket(bucket)) continue;
      if (!map.has(bucket)) map.set(bucket, { name: bucket, files: 0, size: 0 });
      if (!isMarker(b.pathname)) {
        map.get(bucket).files++;
        map.get(bucket).size += b.size;
      }
    }
    const buckets = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
    return { buckets, total_size: buckets.reduce((s, b) => s + b.size, 0) };
  },

  async create_bucket(req) {
    const { name = '' } = await readJson(req);
    const bucket = String(name).trim().toLowerCase();
    if (!validBucket(bucket)) {
      throw new HttpError('Nama bucket harus 3-63 karakter: huruf kecil, angka, dan tanda minus (-). Contoh: bucket-akademik');
    }
    if (await bucketExists(bucket)) throw new HttpError(`Bucket "${bucket}" sudah ada.`, 409);
    await put(`${bucket}/${BUCKET_MARKER}`, 'bucket', { access: 'public', addRandomSuffix: false, contentType: 'text/plain' });
    return { message: `Bucket "${bucket}" berhasil dibuat.` };
  },

  async delete_bucket(req) {
    const { name = '' } = await readJson(req);
    await requireBucket(name);
    await deletePrefix(`${name}/`);
    return { message: `Bucket "${name}" berhasil dihapus.` };
  },

  async list(req, q) {
    const bucket = q.get('bucket') || '';
    const path = cleanPath(q.get('path') || '');
    await requireBucket(bucket);
    const base = join(bucket, path) + '/';
    const blobs = await listAll(base);
    if (path && blobs.length === 0) throw new HttpError('Folder tidak ditemukan.', 404);

    const folders = new Map();
    const files = [];
    for (const b of blobs) {
      const rest = b.pathname.slice(base.length);
      if (rest.includes('/')) {
        const name = rest.split('/')[0];
        if (!folders.has(name)) {
          folders.set(name, { type: 'folder', name, bucket, path: join(path, name), files: 0, size: 0, modified: null });
        }
        const f = folders.get(name);
        if (!isMarker(b.pathname)) {
          f.files++;
          f.size += b.size;
        }
        const t = Math.floor(new Date(b.uploadedAt).getTime() / 1000);
        if (!f.modified || t > f.modified) f.modified = t;
      } else if (!isMarker(b.pathname)) {
        files.push(fileItem(b, bucket));
      }
    }
    const byName = (a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' });
    return { bucket, path, items: [...[...folders.values()].sort(byName), ...files.sort(byName)] };
  },

  async create_folder(req) {
    const body = await readJson(req);
    const bucket = body.bucket || '';
    const path = cleanPath(body.path || '');
    const name = String(body.name || '').trim();
    if (!validSegment(name)) throw new HttpError('Nama folder hanya boleh huruf, angka, spasi, _ - . ( )');
    await requireBucket(bucket);
    const prefix = join(bucket, path, name) + '/';
    const existing = await list({ prefix, limit: 1 });
    if (existing.blobs.length) throw new HttpError(`Folder "${name}" sudah ada.`, 409);
    await put(prefix + FOLDER_MARKER, 'folder', { access: 'public', addRandomSuffix: false, contentType: 'text/plain' });
    return { message: `Folder "${name}" berhasil dibuat.` };
  },

  async upload(req, q) {
    const bucket = q.get('bucket') || '';
    const path = cleanPath(q.get('path') || '');
    const original = String(q.get('name') || '').split(/[\\/]/).pop();
    const ext = original.includes('.') ? original.split('.').pop().toLowerCase() : '';
    if (!ALLOWED_EXT[ext]) {
      throw new HttpError(`Format tidak diizinkan (hanya ${Object.keys(ALLOWED_EXT).join(', ').toUpperCase()}).`, 415);
    }
    await requireBucket(bucket);

    // Bersihkan nama file dari karakter berbahaya
    let safe = original.replace(/[^A-Za-z0-9 _\-.()]/g, '_').replace(/^\.+/, '');
    if (!validSegment(safe)) safe = `file_${Date.now()}.${ext}`;

    const data = await readBody(req, MAX_FILE_SIZE);
    if (!data.length) throw new HttpError('File kosong.');

    // Hindari menimpa file yang sudah ada: tambahkan (1), (2), ...
    const dir = join(bucket, path);
    const siblings = new Set((await listAll(dir + '/')).map((b) => b.pathname));
    const base = safe.slice(0, safe.length - ext.length - 1);
    for (let n = 1; siblings.has(`${dir}/${safe}`); n++) safe = `${base} (${n}).${ext}`;

    const blob = await put(`${dir}/${safe}`, data, {
      access: 'public',
      addRandomSuffix: false,
      contentType: ALLOWED_EXT[ext],
    });
    return { uploaded: [safe], url: blob.url };
  },

  async delete_item(req) {
    const body = await readJson(req);
    const bucket = body.bucket || '';
    const path = cleanPath(body.path || '');
    if (!path) throw new HttpError('Gunakan hapus bucket untuk menghapus bucket.');
    await requireBucket(bucket);
    const name = path.split('/').pop();
    let count;
    if (body.type === 'folder') {
      count = await deletePrefix(`${bucket}/${path}/`);
    } else {
      const r = await list({ prefix: `${bucket}/${path}`, limit: 10 });
      const target = r.blobs.find((b) => b.pathname === `${bucket}/${path}`);
      if (target) await del(target.url);
      count = target ? 1 : 0;
    }
    if (!count) throw new HttpError('Item tidak ditemukan.', 404);
    return { message: `"${name}" berhasil dihapus.` };
  },

  async search(req, q) {
    const keyword = (q.get('q') || '').trim();
    const only = q.get('bucket') || '';
    if (!keyword) throw new HttpError('Masukkan kata kunci pencarian.');
    if (only) checkBucket(only);
    const k = keyword.toLowerCase();

    const blobs = await listAll(only ? `${only}/` : '');
    const results = [];
    const seenFolders = new Set();
    for (const b of blobs) {
      const bucket = b.pathname.split('/')[0];
      if (!validBucket(bucket)) continue;
      const rel = b.pathname.slice(bucket.length + 1);
      const segments = rel.split('/');
      // Folder yang namanya cocok
      for (let i = 0; i < segments.length - 1; i++) {
        const fpath = segments.slice(0, i + 1).join('/');
        const key = `${bucket}/${fpath}`;
        if (!seenFolders.has(key) && segments[i].toLowerCase().includes(k)) {
          seenFolders.add(key);
          results.push({ type: 'folder', name: segments[i], bucket, path: fpath, folder: segments.slice(0, i).join('/'), size: 0, modified: null });
        }
      }
      // File yang namanya cocok
      if (!isMarker(b.pathname) && segments[segments.length - 1].toLowerCase().includes(k)) {
        results.push(fileItem(b, bucket));
      }
    }
    results.sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
    return { query: keyword, count: results.length, results };
  },
};

const POST_ONLY = new Set(['create_bucket', 'delete_bucket', 'create_folder', 'upload', 'delete_item']);

// ---------- Handler ----------
export default async function handler(req, res) {
  const q = new URL(req.url, 'http://localhost').searchParams;
  const action = q.get('action') || '';
  try {
    const fn = actions[action];
    if (!fn) throw new HttpError('Aksi tidak dikenal.', 404);
    if (POST_ONLY.has(action) && req.method !== 'POST') throw new HttpError('Gunakan metode POST.', 405);
    const data = await fn(req, q);
    send(res, 200, { ok: true, ...data });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    const message =
      status === 500
        ? e?.message?.includes('token') || e?.message?.includes('store')
          ? 'Blob storage belum terhubung. Buat Blob Store (Public) di menu Storage Vercel lalu Redeploy.'
          : 'Terjadi kesalahan di server: ' + (e?.message || e)
        : e.message;
    send(res, status, { ok: false, error: message });
  }
}
