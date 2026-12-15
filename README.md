# Bucket Storage – UAS Cloud Computing

Aplikasi web simulasi **Bucket Storage** (mirip Amazon S3 / Google Cloud Storage) untuk mengelola dokumen akademik institusi pendidikan.
Di-deploy ke **Vercel** (serverless) dengan penyimpanan **Vercel Blob** (object storage) dan bisa diakses publik.

## Fitur

| Fitur | Keterangan |
|---|---|
| Buat bucket | Nama 3–63 karakter: huruf kecil, angka, `-` (aturan penamaan seperti S3/GCS) |
| Hapus bucket | Wajib ketik ulang nama bucket sebagai konfirmasi |
| Folder | Buat folder & sub-folder, navigasi lewat breadcrumb |
| Upload file | Tombol **Unggah file** atau **drag & drop**, banyak file sekaligus, ada progress bar |
| Validasi | Hanya PDF, DOCX, XLSX, JPG/JPEG, maks 4 MB per file |
| Pencarian | Cari berdasarkan nama file/folder di **semua bucket** atau bucket aktif saja, kata kunci di-highlight |
| Akses publik | Setiap file punya URL publik di Vercel Blob, tombol **Salin link** & **Unduh** |
| Statistik | Jumlah file per bucket & total kapasitas terpakai |

## Teknologi

| Komponen | Teknologi |
|---|---|
| Frontend | HTML, CSS, JavaScript (tanpa framework) |
| Backend | Node.js – Vercel Serverless Function (`api/storage.js`) |
| Storage | Vercel Blob (object storage, akses publik) |
| Hosting / Web server | Vercel Edge Network (CDN + HTTPS otomatis) |
| Source code | GitHub (auto-deploy setiap `git push`) |

## Struktur Project

```
├── index.html          # Halaman utama (frontend)
├── assets/
│   ├── style.css       # Tampilan
│   └── app.js          # Logika frontend (fetch ke API)
├── api/
│   └── storage.js      # Backend: REST API bucket, folder, upload, search
├── package.json        # Dependency (@vercel/blob) & konfigurasi Node
├── vercel.json         # Konfigurasi Vercel (function, security headers)
└── .gitignore
```

## Arsitektur

```
 [Browser user]
       │  HTTPS
       ▼
 ┌──────────────────────── Vercel ────────────────────────┐
 │  Edge Network / CDN                                     │
 │   ├─ index.html, assets/*   → file statis (frontend)    │
 │   └─ /api/storage           → Serverless Function (Node)│
 │                                   │                     │
 │                                   ▼  @vercel/blob SDK   │
 │                          Vercel Blob Storage (public)   │
 │                           bucket-akademik/Data_Nilai/…  │
 └─────────────────────────────────────────────────────────┘
 GitHub repo ──(git push = auto deploy)──► Vercel
```

**Konsep bucket & folder.** Object storage tidak punya folder asli. Bucket dan folder disimulasikan dengan *prefix* nama object, sama seperti di Amazon S3:

```
bucket-akademik/.bucket                         ← penanda bucket
bucket-akademik/Data_Nilai/.keep                ← penanda folder
bucket-akademik/Data_Nilai/Nilai_UTS.xlsx       ← file
```

**Alur upload.** Browser kirim file → `POST /api/storage?action=upload` → validasi ekstensi, ukuran & nama → `put()` ke Vercel Blob → file langsung punya URL publik.

## Endpoint API

| Method | Endpoint | Fungsi |
|---|---|---|
| GET  | `/api/storage?action=list_buckets` | Daftar bucket + jumlah file + ukuran |
| POST | `/api/storage?action=create_bucket` `{name}` | Buat bucket |
| POST | `/api/storage?action=delete_bucket` `{name}` | Hapus bucket |
| GET  | `/api/storage?action=list&bucket=..&path=..` | Isi folder |
| POST | `/api/storage?action=create_folder` `{bucket,path,name}` | Buat folder |
| POST | `/api/storage?action=upload&bucket=..&path=..&name=..` (body = file) | Upload file |
| POST | `/api/storage?action=delete_item` `{bucket,path,type}` | Hapus file/folder |
| GET  | `/api/storage?action=search&q=..[&bucket=..]` | Cari file berdasarkan nama |

## Keamanan

- Nama bucket, folder & file divalidasi (regex) untuk mencegah *path traversal* (`../`).
- Hanya ekstensi PDF/DOCX/XLSX/JPG yang diterima, file lain (misal `.php`, `.exe`) ditolak.
- Batas ukuran 4 MB per file dicek di frontend **dan** backend.
- Token Blob disimpan sebagai *environment variable* di Vercel, tidak ada di source code.
- Security header (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`) diatur lewat `vercel.json`.
- HTTPS otomatis dari Vercel.

---

## Panduan Deploy ke Vercel (gratis, tanpa kartu kredit)

### 1. Push ke GitHub
```bash
git add -A
git commit -m "Versi Vercel"
git push
```

### 2. Import project ke Vercel
1. Buka <https://vercel.com/signup> → **Continue with GitHub**, pilih paket **Hobby** (gratis).
2. Klik **Add New… → Project**, lalu **Import** repo `uascloudcomputing`.
3. **Framework Preset**: `Other`. Sisanya biarkan default → klik **Deploy**.

### 3. Buat Blob Storage
1. Di dashboard project, buka tab **Storage → Create Database → Blob**.
2. Beri nama (misal `bucket-storage-blob`), pilih access **Public**, klik **Create**.
3. Hubungkan ke project (**Connect Project**), centang semua environment. Vercel otomatis menambahkan env `BLOB_READ_WRITE_TOKEN`.

### 4. Redeploy
Tab **Deployments** → titik tiga di deployment teratas → **Redeploy**. Setelah selesai, buka domain `https://uascloudcomputing-xxx.vercel.app`.

### Troubleshooting
| Masalah | Solusi |
|---|---|
| Muncul "Blob storage belum terhubung" | Cek langkah 3 (Blob Store **Public** & sudah di-connect), lalu **Redeploy** |
| Upload ditolak "melebihi 4 MB" | Batas body request Vercel Function 4,5 MB, kompres file dulu |
| Halaman 404 | Pastikan `index.html` ada di root repo (bukan di dalam sub-folder) |
| Error lain | Tab **Logs** di dashboard Vercel |

## Menjalankan di Lokal (opsional)
```bash
npm i -g vercel
vercel link
vercel env pull
vercel dev
```
Lalu buka <http://localhost:3000>.
