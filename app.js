(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const MUTE_KEY = 'zx_uploader_popup_mute_until';
  const MUTE_MS = 24 * 60 * 60 * 1000;
  const DEFAULT_TAG = '@zx.image #zxuploader';

  const I18N = {
    id: {
      subtitle: 'Local MP4 patcher',
      navStudio: 'TikTok Studio ↗',
      heroTitle: '<span class="hero-grad-bright">Local MP4 Patcher</span><br /><span class="hero-grad-soft">For High Quality.</span>',
      heroSub: 'Pemrosesan lokal di browser · Tanpa akun · Siap untuk TikTok Studio',
      dropTitle: 'Pilih atau tarik video',
      dropHint: 'MP4 · MOV · M4V — diproses langsung di perangkat',
      pick: 'Pilih Video',
      reset: 'Ganti',
      lblRes: 'Resolusi',
      lblFps: 'FPS',
      lblBitrate: 'Bitrate',
      lblCodec: 'Codec',
      ready: 'Siap di-patch',
      reading: 'Membaca file video…',
      patching: 'Memodifikasi struktur MP4…',
      done: 'Selesai — siap di-download',
      failed: 'Gagal patch: ',
      patchBtn: 'Patch Video',
      downloadBtn: 'Download MP4',
      guideTitle: 'Alur Singkat',
      studioBtn: 'TikTok Studio ↗',
      steps: [
        '<strong>Pilih Video</strong> — Ambil file MP4/MOV dari galeri atau perangkat.',
        '<strong>Patch Lokal</strong> — Tekan Patch Video lalu unduh hasilnya.',
        '<strong>Upload</strong> — Unggah lewat TikTok Studio Web (Mode Desktop).'
      ],
      specsTitle: 'Spesifikasi',
      specKey1: 'Pemrosesan',
      specVal1: '100% Lokal (Browser)',
      specKey2: 'Format',
      specKey3: 'Re-encode',
      specVal3: 'Tidak (Container only)',
      specKey4: 'Upload Target',
      modalTitle: 'Video Selesai Di-patch',
      modalDesc: 'Jika berkenan, sertakan tag ini di caption saat upload untuk membantu pengecekan jika hasil video terkompres atau bermasalah.',
      copyTag: 'Salin Tag',
      copied: 'Disalin!',
      muteLabel: 'Jangan tampilkan selama 24 jam',
      modalStudio: 'Buka TikTok Studio ↗',
      modalClose: 'Tutup'
    },
    en: {
      subtitle: 'Local MP4 patcher',
      navStudio: 'TikTok Studio ↗',
      heroTitle: '<span class="hero-grad-bright">Local MP4 Patcher</span><br /><span class="hero-grad-soft">For High Quality.</span>',
      heroSub: 'Client-side processing · No account required · Ready for TikTok Studio',
      dropTitle: 'Select or drop a video',
      dropHint: 'MP4 · MOV · M4V — processed directly on device',
      pick: 'Select Video',
      reset: 'Change',
      lblRes: 'Resolution',
      lblFps: 'FPS',
      lblBitrate: 'Bitrate',
      lblCodec: 'Codec',
      ready: 'Ready to patch',
      reading: 'Reading video file…',
      patching: 'Patching MP4 container…',
      done: 'Done — ready to download',
      failed: 'Patch failed: ',
      patchBtn: 'Patch Video',
      downloadBtn: 'Download MP4',
      guideTitle: 'Quick Flow',
      studioBtn: 'TikTok Studio ↗',
      steps: [
        '<strong>Select Video</strong> — Pick an MP4/MOV file from your device.',
        '<strong>Patch Locally</strong> — Click Patch Video then download the output.',
        '<strong>Upload</strong> — Post via TikTok Studio Web (Desktop Mode).'
      ],
      specsTitle: 'Specifications',
      specKey1: 'Processing',
      specVal1: 'Local (In-browser)',
      specKey2: 'Formats',
      specKey3: 'Re-encoding',
      specVal3: 'None (Container only)',
      specKey4: 'Upload Target',
      modalTitle: 'Video Patched',
      modalDesc: 'Optional: include this tag in your caption to help check whether your upload gets compressed or runs into issues.',
      copyTag: 'Copy Tag',
      copied: 'Copied!',
      muteLabel: 'Do not show for 24 hours',
      modalStudio: 'Open TikTok Studio ↗',
      modalClose: 'Close'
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
    $('navStudio').textContent = t.navStudio;
    $('heroTitle').innerHTML = t.heroTitle;
    $('heroSub').textContent = t.heroSub;
    $('dropTitle').textContent = t.dropTitle;
    $('dropHint').textContent = t.dropHint;
    $('btnPick').textContent = t.pick;
    $('btnReset').textContent = t.reset;
    $('btnPatch').textContent = t.patchBtn;
    $('btnDownload').textContent = t.downloadBtn;
    $('guideTitle').textContent = t.guideTitle;
    $('btnStudio').textContent = t.studioBtn;
    $('stepsList').innerHTML = t.steps.map((s) => '<li>' + s + '</li>').join('');
    $('specsTitle').textContent = t.specsTitle;
    $('specKey1').textContent = t.specKey1;
    $('specVal1').textContent = t.specVal1;
    $('specKey2').textContent = t.specKey2;
    $('specKey3').textContent = t.specKey3;
    $('specVal3').textContent = t.specVal3;
    $('specKey4').textContent = t.specKey4;
    $('modalTitle').textContent = t.modalTitle;
    $('modalDesc').textContent = t.modalDesc;
    $('btnCopyTag').textContent = t.copyTag;
    $('muteLabel').textContent = t.muteLabel;
    $('btnModalStudio').textContent = t.modalStudio;
    $('btnModalClose').textContent = t.modalClose;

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

  function isModalMuted() {
    try {
      const until = Number(localStorage.getItem(MUTE_KEY) || 0);
      return Date.now() < until;
    } catch (e) {
      return false;
    }
  }

  function setModalMute(mute) {
    try {
      if (mute) {
        localStorage.setItem(MUTE_KEY, String(Date.now() + MUTE_MS));
      } else {
        localStorage.removeItem(MUTE_KEY);
      }
    } catch (e) {}
  }

  function openTagModal() {
    if (isModalMuted()) return;
    $('chkMute24h').checked = false;
    $('btnCopyTag').textContent = I18N[lang].copyTag;
    $('tagModal').classList.remove('hidden');
  }

  function closeTagModal() {
    if ($('chkMute24h').checked) {
      setModalMute(true);
    }
    $('tagModal').classList.add('hidden');
  }

  async function copyTag() {
    const text = DEFAULT_TAG;
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (_) {}
      ta.remove();
    }
    $('btnCopyTag').textContent = I18N[lang].copied;
    setTimeout(() => {
      $('btnCopyTag').textContent = I18N[lang].copyTag;
    }, 1600);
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
      // Metadata preview optional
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
      $('reportBox').textContent = `ZX Engine · ${mode} · ${outSize} · ${patchedName}`;
      $('reportBox').classList.remove('hidden');

      openTagModal();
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

  // Modal events
  $('btnCopyTag').addEventListener('click', copyTag);
  $('btnModalClose').addEventListener('click', closeTagModal);
  $('btnModalCloseX').addEventListener('click', closeTagModal);
  $('chkMute24h').addEventListener('change', (e) => setModalMute(e.target.checked));
  $('tagModal').addEventListener('click', (e) => {
    if (e.target === $('tagModal')) closeTagModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('tagModal').classList.contains('hidden')) {
      closeTagModal();
    }
  });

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
