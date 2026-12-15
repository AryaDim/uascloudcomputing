/**
 * Bucket Storage - Frontend
 * Berkomunikasi dengan backend api.php memakai fetch / XMLHttpRequest.
 */
(() => {
  const API = '/api/storage';
  const MAX_SIZE = 4 * 1024 * 1024; // batas body request Vercel Function
  const ALLOWED = ['pdf', 'docx', 'xlsx', 'jpg', 'jpeg'];

  const state = {
    buckets: [],
    bucket: null,   // bucket aktif
    path: '',       // folder aktif di dalam bucket ("" = root)
    query: '',      // kata kunci pencarian
  };

  let viewSeq = 0; // penanda request terbaru (mencegah tampilan tertukar)

  const $ = (id) => document.getElementById(id);
  const el = {
    bucketList: $('bucketList'), usage: $('usage'), breadcrumb: $('breadcrumb'), panel: $('panel'),
    search: $('searchInput'), searchAll: $('searchAll'), dropzone: $('dropzone'), dropTarget: $('dropTarget'),
    fileInput: $('fileInput'), progress: $('progress'), progressBar: $('progressBar'), progressText: $('progressText'),
    btnCreateBucket: $('btnCreateBucket'), btnNewFolder: $('btnNewFolder'), btnUpload: $('btnUpload'), btnDeleteBucket: $('btnDeleteBucket'),
  };

  // ---------------- Util ----------------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function formatSize(b) {
    if (!b) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), u.length - 1);
    return (b / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
  }

  const formatDate = (t) => !t ? '-' : new Date(t * 1000).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

  function highlight(text, q) {
    if (!q) return esc(text);
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return esc(text);
    return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
  }

  function icon(item) {
    if (item.type === 'folder') return '<span class="icon folder">DIR</span>';
    const ext = item.name.split('.').pop().toLowerCase();
    const cls = ALLOWED.includes(ext) ? ext : 'other';
    return `<span class="icon ${cls}">${esc(ext.toUpperCase().slice(0, 4))}</span>`;
  }

  function toast(msg, type = '') {
    const t = document.createElement('div');
    t.className = 'toast ' + type;
    t.textContent = msg;
    $('toasts').appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  async function api(action, { method = 'GET', params = {}, body = null } = {}) {
    const qs = new URLSearchParams({ action, ...params });
    const opt = { method };
    if (body) {
      opt.headers = { 'Content-Type': 'application/json' };
      opt.body = JSON.stringify(body);
    }
    const res = await fetch(`${API}?${qs}`, opt);
    let data;
    try { data = await res.json(); } catch { throw new Error('Respon server tidak valid (HTTP ' + res.status + ')'); }
    if (!data.ok) throw new Error(data.error || 'Terjadi kesalahan');
    return data;
  }

  // ---------------- Dialog ----------------
  function ask({ title, text = '', value = '', hint = '', okText = 'OK', danger = false, input = true }) {
    const dlg = $('dialog');
    $('dialogTitle').textContent = title;
    $('dialogText').textContent = text;
    $('dialogHint').textContent = hint;
    const inp = $('dialogInput');
    inp.hidden = !input;
    inp.value = value;
    const ok = $('dialogOk');
    ok.textContent = okText;
    ok.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
    dlg.showModal();
    if (input) inp.focus();
    return new Promise((resolve) => {
      const done = (v) => {
        dlg.close();
        $('dialogForm').onsubmit = null;
        $('dialogCancel').onclick = null;
        dlg.oncancel = null;
        resolve(v);
      };
      $('dialogForm').onsubmit = (e) => { e.preventDefault(); done(input ? inp.value.trim() : true); };
      $('dialogCancel').onclick = () => done(null);
      dlg.oncancel = () => done(null);
    });
  }

  // ---------------- Bucket ----------------
  async function loadBuckets() {
    try {
      const data = await api('list_buckets');
      state.buckets = data.buckets;
      el.usage.textContent = `Total terpakai: ${formatSize(data.total_size)} di ${data.buckets.length} bucket`;
      if (state.bucket && !data.buckets.find((b) => b.name === state.bucket)) state.bucket = null;
      if (!state.bucket && data.buckets.length) state.bucket = data.buckets[0].name;
      renderBuckets();
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  function renderBuckets() {
    el.bucketList.innerHTML = state.buckets.length
      ? state.buckets.map((b) => `
          <button class="bucket-item ${b.name === state.bucket ? 'active' : ''}" data-bucket="${esc(b.name)}" title="${formatSize(b.size)}">
            <span>${esc(b.name)}</span><span class="count">${b.files}</span>
          </button>`).join('')
      : '<div class="loc" style="padding:8px">Belum ada bucket.</div>';
    const has = !!state.bucket;
    [el.btnNewFolder, el.btnUpload, el.btnDeleteBucket].forEach((b) => (b.disabled = !has));
    el.dropzone.classList.toggle('disabled', !has);
  }

  el.bucketList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bucket]');
    if (!btn) return;
    openFolder(btn.dataset.bucket, '');
  });

  el.btnCreateBucket.onclick = async () => {
    const name = await ask({
      title: 'Buat bucket baru',
      text: 'Masukkan nama bucket.',
      value: 'bucket-',
      hint: 'Huruf kecil, angka, dan tanda minus (-). Contoh: bucket-akademik',
      okText: 'Buat',
    });
    if (!name) return;
    try {
      const r = await api('create_bucket', { method: 'POST', body: { name } });
      toast(r.message, 'ok');
      state.bucket = name.toLowerCase();
      state.path = '';
      clearSearch();
      await refresh();
    } catch (e) { toast(e.message, 'err'); }
  };

  el.btnDeleteBucket.onclick = async () => {
    if (!state.bucket) return;
    const b = state.buckets.find((x) => x.name === state.bucket);
    const typed = await ask({
      title: 'Hapus bucket',
      text: `Bucket "${state.bucket}" beserta ${b ? b.files : 0} file di dalamnya akan dihapus permanen. Ketik nama bucket untuk konfirmasi.`,
      hint: state.bucket,
      okText: 'Hapus',
      danger: true,
    });
    if (typed === null) return;
    if (typed !== state.bucket) return toast('Nama bucket tidak cocok, penghapusan dibatalkan.', 'err');
    try {
      const r = await api('delete_bucket', { method: 'POST', body: { name: state.bucket } });
      toast(r.message, 'ok');
      state.bucket = null;
      state.path = '';
      await refresh();
    } catch (e) { toast(e.message, 'err'); }
  };

  // ---------------- Folder & file ----------------
  function openFolder(bucket, path) {
    state.bucket = bucket;
    state.path = path || '';
    clearSearch();
    refresh();
  }

  async function refresh() {
    await loadBuckets();
    if (state.query) return runSearch();
    await loadFolder();
  }

  function renderBreadcrumb() {
    if (!state.bucket) { el.breadcrumb.innerHTML = 'Bucket Storage'; el.dropTarget.textContent = '-'; return; }
    const parts = state.path ? state.path.split('/') : [];
    let html = `<a data-path="">${esc(state.bucket)}</a>`;
    parts.forEach((p, i) => {
      html += `<span class="sep">/</span><a data-path="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</a>`;
    });
    el.breadcrumb.innerHTML = html;
    el.dropTarget.textContent = state.bucket + '/' + (state.path ? state.path + '/' : '');
  }

  el.breadcrumb.addEventListener('click', (e) => {
    const a = e.target.closest('[data-path]');
    if (a) openFolder(state.bucket, a.dataset.path);
  });

  async function loadFolder() {
    renderBreadcrumb();
    if (!state.bucket) {
      el.panel.innerHTML = '<div class="empty">Belum ada bucket. Klik <b>+ Buat bucket</b> untuk memulai.</div>';
      return;
    }
    const seq = ++viewSeq; // abaikan respon lama kalau user sudah pindah bucket/folder
    const { bucket, path } = state;
    try {
      const data = await api('list', { params: { bucket, path } });
      if (seq !== viewSeq || bucket !== state.bucket || path !== state.path) return;
      renderItems(data.items);
    } catch (e) {
      if (seq !== viewSeq) return;
      // folder mungkin sudah dihapus -> kembali ke root bucket
      if (state.path) { state.path = ''; return loadFolder(); }
      el.panel.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    }
  }

  function renderItems(items) {
    if (!items.length) {
      el.panel.innerHTML = '<div class="empty">Folder ini kosong. Unggah file atau buat folder baru.</div>';
      return;
    }
    const nFolder = items.filter((i) => i.type === 'folder').length;
    el.panel.innerHTML = `
      <div class="panel-head"><span>${nFolder} folder, ${items.length - nFolder} file</span></div>
      <table>
        <thead><tr><th>Nama</th><th class="right">Ukuran</th><th class="hide-sm">Diubah</th><th class="right">Aksi</th></tr></thead>
        <tbody>${items.map((i) => rowHtml(i)).join('')}</tbody>
      </table>`;
  }

  function rowHtml(item, extraLoc = '') {
    const isFolder = item.type === 'folder';
    const name = highlight(item.name, state.query);
    const link = isFolder
      ? `<a data-open-folder="${esc(item.path)}" data-bucket="${esc(item.bucket || state.bucket)}">${name}</a>`
      : `<a href="${esc(item.url)}" target="_blank" rel="noopener">${name}</a>`;
    const size = isFolder ? (item.files !== undefined ? `${item.files} file` : '-') : formatSize(item.size);
    const actions = isFolder ? '' : `<a class="btn btn-sm" href="${esc(item.downloadUrl || item.url)}">Unduh</a> <button class="btn btn-sm" data-copy="${esc(item.url)}">Salin link</button> `;
    return `
      <tr>
        <td class="name">${icon(item)}<div>${link}${extraLoc}</div></td>
        <td class="right muted">${size}</td>
        <td class="muted hide-sm">${formatDate(item.modified)}</td>
        <td class="right">${actions}<button class="btn btn-sm btn-danger" data-delete="${esc(item.path)}" data-type="${item.type}" data-bucket="${esc(item.bucket || state.bucket)}" data-name="${esc(item.name)}">Hapus</button></td>
      </tr>`;
  }

  el.panel.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-open-folder]');
    if (f) return openFolder(f.dataset.bucket, f.dataset.openFolder);

    const c = e.target.closest('[data-copy]');
    if (c) {
      const url = new URL(c.dataset.copy, location.href).href;
      try { await navigator.clipboard.writeText(url); toast('Link publik disalin: ' + url, 'ok'); }
      catch { prompt('Salin link ini:', url); }
      return;
    }

    const d = e.target.closest('[data-delete]');
    if (d) {
      const ok = await ask({ title: 'Hapus item', text: `Hapus "${d.dataset.name}"? Tindakan ini tidak bisa dibatalkan.`, input: false, okText: 'Hapus', danger: true });
      if (!ok) return;
      try {
        const r = await api('delete_item', { method: 'POST', body: { bucket: d.dataset.bucket, path: d.dataset.delete, type: d.dataset.type } });
        toast(r.message, 'ok');
        refresh();
      } catch (err) { toast(err.message, 'err'); }
    }
  });

  el.btnNewFolder.onclick = async () => {
    const name = await ask({ title: 'Folder baru', text: `Buat folder di ${state.bucket}/${state.path}`, hint: 'Contoh: Data_Mahasiswa', okText: 'Buat' });
    if (!name) return;
    try {
      const r = await api('create_folder', { method: 'POST', body: { bucket: state.bucket, path: state.path, name } });
      toast(r.message, 'ok');
      refresh();
    } catch (e) { toast(e.message, 'err'); }
  };

  // ---------------- Upload ----------------
  el.btnUpload.onclick = () => el.fileInput.click();
  el.fileInput.onchange = () => { upload([...el.fileInput.files]); el.fileInput.value = ''; };

  ['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => {
    e.preventDefault();
    if (state.bucket) el.dropzone.classList.add('over');
  }));
  ['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => {
    e.preventDefault();
    if (ev === 'dragleave' && e.relatedTarget) return;
    el.dropzone.classList.remove('over');
  }));
  document.addEventListener('drop', (e) => {
    if (!state.bucket) return toast('Pilih bucket terlebih dahulu.', 'err');
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) upload(files);
  });

  /** Upload file satu per satu (batas body request Vercel Function 4,5 MB per request). */
  async function upload(files) {
    if (!state.bucket || !files.length) return;
    const bad = files.filter((f) => !ALLOWED.includes(f.name.split('.').pop().toLowerCase()));
    if (bad.length) toast('Dilewati (format tidak didukung): ' + bad.map((f) => f.name).join(', '), 'err');
    const big = files.filter((f) => !bad.includes(f) && f.size > MAX_SIZE);
    if (big.length) toast('Dilewati (lebih dari 4 MB): ' + big.map((f) => f.name).join(', '), 'err');
    const good = files.filter((f) => !bad.includes(f) && !big.includes(f));
    if (!good.length) return;

    const bucket = state.bucket;
    const path = state.path;
    const total = good.reduce((s, f) => s + f.size, 0) || 1;
    let done = 0;
    let ok = 0;
    el.progress.hidden = false;

    for (const [i, file] of good.entries()) {
      try {
        await sendFile(file, bucket, path, (loaded) => {
          const pct = Math.round(((done + loaded) / total) * 100);
          el.progressBar.style.width = pct + '%';
          el.progressText.textContent = `Mengunggah ${i + 1}/${good.length}: ${file.name} (${pct}%)`;
        });
        ok++;
      } catch (e) {
        toast(`${file.name}: ${e.message}`, 'err');
      }
      done += file.size;
    }

    el.progress.hidden = true;
    el.progressBar.style.width = '0';
    if (ok) toast(`${ok} file berhasil diunggah ke ${bucket}/${path}`, 'ok');
    refresh();
  }

  function sendFile(file, bucket, path, onProgress) {
    return new Promise((resolve, reject) => {
      const qs = new URLSearchParams({ action: 'upload', bucket, path, name: file.name });
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API}?${qs}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded);
      xhr.onload = () => {
        let data;
        try { data = JSON.parse(xhr.responseText); } catch { return reject(new Error('Upload gagal (HTTP ' + xhr.status + ')')); }
        data.ok ? resolve(data) : reject(new Error(data.error || 'Upload gagal'));
      };
      xhr.onerror = () => reject(new Error('Koneksi terputus'));
      xhr.send(file);
    });
  }

  // ---------------- Pencarian ----------------
  let timer;
  el.search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.query = el.search.value.trim();
      state.query ? runSearch() : loadFolder();
    }, 250);
  });
  el.search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { clearSearch(); loadFolder(); } });
  el.searchAll.addEventListener('change', () => { if (state.query) runSearch(); });

  function clearSearch() { state.query = ''; el.search.value = ''; }

  async function runSearch() {
    const seq = ++viewSeq;
    const q = state.query;
    const all = el.searchAll.checked || !state.bucket;
    const scope = all ? 'semua bucket' : state.bucket;
    el.breadcrumb.innerHTML = `Hasil pencarian <span class="sep">/</span> <a data-path="">kembali</a>`;
    try {
      const data = await api('search', { params: all ? { q } : { q, bucket: state.bucket } });
      if (seq !== viewSeq || q !== state.query) return; // hasil kedaluwarsa
      const head = `<div class="panel-head"><span>Kata kunci <strong>"${esc(q)}"</strong> di ${esc(scope)}</span><span>${data.count} hasil ditemukan</span></div>`;
      if (!data.count) {
        el.panel.innerHTML = head + `<div class="empty">Tidak ada file atau folder dengan nama yang mengandung "${esc(q)}".</div>`;
        return;
      }
      el.panel.innerHTML = head + `
        <table>
          <thead><tr><th>Nama &amp; lokasi</th><th class="right">Ukuran</th><th class="hide-sm">Diubah</th><th class="right">Aksi</th></tr></thead>
          <tbody>${data.results.map((r) => rowHtml(r,
            `<div class="loc">di <a data-open-folder="${esc(r.folder)}" data-bucket="${esc(r.bucket)}">${esc(r.bucket)}/${esc(r.folder ? r.folder + '/' : '')}</a></div>`)).join('')}</tbody>
        </table>`;
    } catch (e) { toast(e.message, 'err'); }
  }

  // ---------------- Start ----------------
  refresh();
})();
