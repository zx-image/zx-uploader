(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const I18N = {
    id: {
      subtitle: 'Patch MP4 lokal untuk upload kualitas tinggi',
      dropTitle: 'Pilih atau tarik video ke sini',
      dropHint: 'Mendukung MP4 / MOV / M4V · 100% lokal di perangkat',
      pick: 'Pilih Video',
      reset: 'Ganti',
      lblRes: 'Resolusi',
      lblFps: 'FPS',
      lblBitrate: 'Bitrate',
      lblCodec: 'Codec',
      ready: 'Siap di-patch',
      reading: 'Membaca file video…',
      patching: 'Memodifikasi struktur MP4…',
      done: 'Selesai! Siap di-download',
      failed: 'Gagal patch: ',
      patchBtn: 'Patch Video Sekarang',
      downloadBtn: 'Download Hasil Patch',
      guideTitle: 'Cara Pakai (3 Langkah)',
      studioBtn: 'Buka TikTok Studio ↗',
      steps: [
        'Pilih file video <strong>MP4/MOV</strong> dari perangkatmu.',
        'Tekan <strong>Patch Video Sekarang</strong> lalu <strong>Download Hasil Patch</strong>.',
        'Upload file hasil download lewat <strong>TikTok Studio Web</strong> dengan <strong>Mode Desktop</strong> aktif di browser.'
      ],
      privacy: 'Semua proses berjalan lokal di browsermu. Tidak ada file yang dikirim ke server, tidak perlu login TikTok di sini, dan tidak ada tag atau watermark tersembunyi.'
    },
    en: {
      subtitle: 'Local MP4 container patcher for high-quality uploads',
      dropTitle: 'Select or drop a video here',
      dropHint: 'Supports MP4 / MOV / M4V · 100% local on device',
      pick: 'Select Video',
      reset: 'Change',
      lblRes: 'Resolution',
      lblFps: 'FPS',
      lblBitrate: 'Bitrate',
      lblCodec: 'Codec',
      ready: 'Ready to patch',
      reading: 'Reading video file…',
      patching: 'Patching MP4 structure…',
      done: 'Done! Ready to download',
      failed: 'Patch failed: ',
      patchBtn: 'Patch Video Now',
      downloadBtn: 'Download Patched Video',
      guideTitle: 'How to Use (3 Steps)',
      studioBtn: 'Open TikTok Studio ↗',
      steps: [
        'Choose an <strong>MP4/MOV</strong> video from your device.',
        'Click <strong>Patch Video Now</strong> then <strong>Download Patched Video</strong>.',
        'Upload the downloaded file on <strong>TikTok Studio Web</strong> with <strong>Desktop Mode</strong> enabled.'
      ],
      privacy: 'Everything runs locally inside your browser. No file is uploaded to any server, no TikTok login required here, and no hidden tags or watermarks.'
    }
  };

  let lang = 'id';
  let currentFile = null;
  let patchedUrl = null;
  let patchedName = '';
  let stateKey = 'ready';

  function setStatus(kind, text) {
    const dot = $('statusDot');
    dot.className = 'dot' + (kind ? ' ' + kind : '');
    $('statusText').textContent = text;
  }

  function applyLang() {
    const t = I18N[lang];
    document.documentElement.lang = lang;
    $('subtitle').textContent = t.subtitle;
    $('dropTitle').textContent = t.dropTitle;
    $('dropHint').textContent = t.dropHint;
    $('btnPick').textContent = t.pick;
    $('btnReset').textContent = t.reset;
    $('btnPatch').textContent = t.patchBtn;
    $('btnDownload').textContent = t.downloadBtn;
    $('guideTitle').textContent = t.guideTitle;
    $('btnStudio').textContent = t.studioBtn;
    $('privacyNote').textContent = t.privacy;
    $('stepsList').innerHTML = t.steps.map((s) => '<li>' + s + '</li>').join('');
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (t[k]) el.textContent = t[k];
    });
    $('btnLangId').classList.toggle('active', lang === 'id');
    $('btnLangEn').classList.toggle('active', lang === 'en');
    if (stateKey === 'ready' || stateKey === 'done') {
      setStatus(stateKey === 'done' ? 'ok' : '', t[stateKey]);
    }
  }

  function clearBlob() {
    if (patchedUrl) {
      URL.revokeObjectURL(patchedUrl);
      patchedUrl = null;
    }
  }

  function formatOutputName(name) {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    return base + '_zx.mp4';
  }

  async function handleFile(file) {
    if (!file) return;
    clearBlob();
    currentFile = file;
    patchedName = formatOutputName(file.name);

    $('dropZone').classList.add('hidden');
    $('fileCard').classList.remove('hidden');
    $('btnDownload').classList.add('hidden');
    $('reportBox').classList.add('hidden');
    $('btnPatch').disabled = false;

    $('fileName').textContent = file.name;
    $('fileSize').textContent = globalThis.ZxMeta.fmt.size(file.size);
    $('mRes').textContent = '—';
    $('mFps').textContent = '—';
    $('mBitrate').textContent = '—';
    $('mCodec').textContent = '—';

    stateKey = 'ready';
    setStatus('', I18N[lang].ready);

    try {
      const buf = await file.arrayBuffer();
      const meta = globalThis.ZxMeta.parse(new Uint8Array(buf));
      $('mRes').textContent = globalThis.ZxMeta.fmt.res(meta);
      $('mFps').textContent = globalThis.ZxMeta.fmt.fps(meta);
      $('mBitrate').textContent = globalThis.ZxMeta.fmt.bitrate(meta);
      $('mCodec').textContent = meta.codec || '—';
    } catch (e) {
      // Metadata preview is optional; user can still attempt patching
    }
  }

  async function runPatch() {
    if (!currentFile) return;
    clearBlob();
    $('btnPatch').disabled = true;
    $('btnDownload').classList.add('hidden');
    $('reportBox').classList.add('hidden');

    try {
      stateKey = 'reading';
      setStatus('work', I18N[lang].reading);
      const buf = await currentFile.arrayBuffer();
      const inputBytes = new Uint8Array(buf);

      stateKey = 'patching';
      setStatus('work', I18N[lang].patching);
      await new Promise((r) => setTimeout(r, 30));

      const res = globalThis.ZxMp4Patcher.processAndReport(inputBytes);
      const blob = new Blob([res.bytes], { type: 'video/mp4' });
      patchedUrl = URL.createObjectURL(blob);

      stateKey = 'done';
      setStatus('ok', I18N[lang].done);
      $('btnDownload').classList.remove('hidden');

      const mode = res.report && res.report.containerMode ? res.report.containerMode : 'primary';
      const outSize = globalThis.ZxMeta.fmt.size(res.bytes.byteLength);
      $('reportBox').textContent = `Engine: ZX Uploader · Mode: ${mode} · Output: ${outSize} (${patchedName})`;
      $('reportBox').classList.remove('hidden');
    } catch (err) {
      stateKey = 'failed';
      const msg = err && err.message ? err.message : String(err);
      setStatus('err', I18N[lang].failed + msg);
    } finally {
      $('btnPatch').disabled = false;
    }
  }

  function downloadPatched() {
    if (!patchedUrl) return;
    const a = document.createElement('a');
    a.href = patchedUrl;
    a.download = patchedName || 'video_zx.mp4';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function resetAll() {
    clearBlob();
    currentFile = null;
    $('fileInput').value = '';
    $('fileCard').classList.add('hidden');
    $('dropZone').classList.remove('hidden');
    $('btnDownload').classList.add('hidden');
    $('reportBox').classList.add('hidden');
  }

  // Events
  $('btnLangId').addEventListener('click', () => { lang = 'id'; applyLang(); });
  $('btnLangEn').addEventListener('click', () => { lang = 'en'; applyLang(); });
  $('btnPick').addEventListener('click', (e) => { e.stopPropagation(); $('fileInput').click(); });
  $('dropZone').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', (e) => handleFile(e.target.files[0]));
  $('btnReset').addEventListener('click', resetAll);
  $('btnPatch').addEventListener('click', runPatch);
  $('btnDownload').addEventListener('click', downloadPatched);

  ['dragenter', 'dragover'].forEach((evt) => {
    $('dropZone').addEventListener(evt, (e) => {
      e.preventDefault();
      $('dropZone').classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    $('dropZone').addEventListener(evt, (e) => {
      e.preventDefault();
      $('dropZone').classList.remove('dragover');
    });
  });
  $('dropZone').addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });

  window.addEventListener('beforeunload', clearBlob);
  applyLang();
})();
