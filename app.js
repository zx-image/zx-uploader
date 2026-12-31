(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const MUTE_KEY = 'zx_uploader_popup_mute_until';
  const MUTE_MS = 24 * 60 * 60 * 1000;
  const DEFAULT_TAG = '@zx.image #zxuploader';

  const I18N = {
    id: {
      subtitle: 'Local MP4 patcher & checker',
      heroTitle: '<span class="hero-grad-bright">Local MP4 Patcher</span><br /><span class="hero-grad-soft">For High Quality.</span>',
      heroSub: 'Pemrosesan lokal untuk upload video berkualitas tinggi di TikTok.',
      tabPatcher: 'Patcher',
      tabChecker: 'Checker',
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
        '<strong>Pilih Video</strong> — Ambil file MP4/MOV dari galeri.',
        '<strong>Patch Lokal</strong> — Tekan Patch Video lalu unduh hasilnya.',
        '<strong>Upload</strong> — Unggah lewat TikTok Studio Web (Mode Desktop).'
      ],
      chkTitle: 'TikTok Video Checker',
      chkSub: 'Tempel tautan video TikTok publik untuk memeriksa metadata teknis dan indikasi visibilitas.',
      paste: 'Tempel',
      checkBtn: 'Cek Video',
      checking: 'Memeriksa metadata video…',
      chkLblRes: 'Resolusi',
      chkLblFps: 'FPS',
      chkLblBitrate: 'Bitrate',
      chkLblCodec: 'Codec',
      chkLblSize: 'Ukuran',
      chkLblColor: 'Warna',
      stViews: 'Views',
      stLikes: 'Likes',
      stComments: 'Komen',
      stShares: 'Share',
      visPublic: 'Shadowban = No',
      visReview: 'Shadowban = Yes',
      visChipPublic: 'Publik',
      visChipReview: 'Dibatasi',
      visNote: 'Shadowban adalah tanda bahwa video mengalami masalah atau pelanggaran terhadap pedoman komunitas, yang dapat menyebabkan pembatasan jangkauan video ke akun lain dan tidak diluncurkan ke FYP.',
      copySummary: 'Salin Ringkasan',
      summaryCopied: 'Tersalin!',
      modalTitle: 'Video Selesai Di-patch',
      modalDesc: 'Jika berkenan, sertakan tag ini di caption saat upload untuk membantu pengecekan jika hasil video terkompres atau bermasalah.',
      copyTag: 'Salin Tag',
      copied: 'Disalin!',
      muteLabel: 'Jangan tampilkan selama 24 jam',
      modalStudio: 'Buka TikTok Studio ↗',
      modalClose: 'Tutup'
    },
    en: {
      subtitle: 'Local MP4 patcher & checker',
      heroTitle: '<span class="hero-grad-bright">Local MP4 Patcher</span><br /><span class="hero-grad-soft">For High Quality.</span>',
      heroSub: 'Local processing for high-quality TikTok video uploads.',
      tabPatcher: 'Patcher',
      tabChecker: 'Checker',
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
      chkTitle: 'TikTok Video Checker',
      chkSub: 'Paste a public TikTok video link to inspect technical metadata and visibility indicators.',
      paste: 'Paste',
      checkBtn: 'Check Video',
      checking: 'Inspecting video metadata…',
      chkLblRes: 'Resolution',
      chkLblFps: 'FPS',
      chkLblBitrate: 'Bitrate',
      chkLblCodec: 'Codec',
      chkLblSize: 'Size',
      chkLblColor: 'Color',
      stViews: 'Views',
      stLikes: 'Likes',
      stComments: 'Comments',
      stShares: 'Shares',
      visPublic: 'Shadowban = No',
      visReview: 'Shadowban = Yes',
      visChipPublic: 'Public',
      visChipReview: 'Limited',
      visNote: 'A shadowban indicates that a video may have community guideline issues or violations, which can restrict its reach to other accounts and prevent it from appearing on the FYP.',
      copySummary: 'Copy Summary',
      summaryCopied: 'Copied!',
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
  let lastCheckSummary = '';

  const ENGINE_INFO = {
    'faststart': {
      label: 'FastStart',
      risk: 'safe',
      riskId: 'Aman',
      riskEn: 'Safe',
      resId: 'Mengikuti video asli (hingga 4K / 60 fps)',
      resEn: 'Follows source (up to 4K / 60 fps)',
      bestId: 'Upload harian cepat & minim risiko flag',
      bestEn: 'Fast daily uploads with lower flag risk',
      descId: 'Memindahkan box moov ke depan dan merapikan offset serta timescale (1000) tanpa menyentuh audio maupun menambahkan track. Ukuran dan detail gambar tetap identik.',
      descEn: 'Moves the moov box forward and normalizes offsets/timescale (1000) without touching audio or adding extra tracks. Original quality remains untouched.'
    },
    'webcodecs': {
      label: 'WebCodecs GPU',
      risk: 'safe',
      riskId: 'Aman',
      riskEn: 'Safe',
      resId: 'Pilihan 1080p (disarankan) atau 720p',
      resEn: 'Selectable 1080p (recommended) or 720p',
      bestId: 'Video mentahan besar / bitrate tidak stabil',
      bestEn: 'Large raw clips or inconsistent bitrates',
      descId: 'Melakukan re-encode bersih memakai akselerasi GPU browser (H.264/HEVC FastStart) dengan opsi kualitas (High / Crisp / Compact) dan target loudness audio. Membutuhkan browser yang mendukung WebCodecs.',
      descEn: 'Runs a clean hardware GPU re-encode in the browser (H.264/HEVC FastStart) with selectable quality (High / Crisp / Compact) and audio loudness. Requires WebCodecs support.'
    },
    'pro-v4': {
      label: 'Pro V4',
      risk: 'mid',
      riskId: 'Sedang',
      riskEn: 'Moderate',
      resId: 'Mengikuti video asli (1080p–4K)',
      resEn: 'Follows source (1080p–4K)',
      bestId: 'Eksperimen menjaga ketajaman audio & detail',
      bestEn: 'Testing audio & detail retention',
      descId: 'Menyesuaikan struktur kontainer MP4 dan menambahkan silent tail pada audio. Risiko deteksi umumnya lebih rendah dibanding metode tail lama, namun tetap gunakan secara wajar.',
      descEn: 'Adjusts MP4 container layout and appends a silent audio tail. Generally lower flag risk than older tail methods, though still use moderately.'
    },
    'v4-slsr': {
      label: 'V4 SLSR',
      risk: 'high',
      riskId: 'Rawan',
      riskEn: 'Risky',
      resId: 'Mengikuti video asli (Box Patch)',
      resEn: 'Follows source (Box Patch)',
      bestId: 'Pengujian lanjutan struktur MP4',
      bestEn: 'Advanced MP4 structure testing',
      descId: 'Melakukan modifikasi box lanjutan pada kontainer MP4 tanpa re-encode. Lebih berisiko terdeteksi oleh filter integritas otomatis platform.',
      descEn: 'Applies advanced MP4 container box modifications without re-encoding. Carries higher risk of triggering automated integrity filters.'
    },
    'legacy-new': {
      label: 'Legacy Tail',
      risk: 'high',
      riskId: 'Rawan',
      riskEn: 'Risky',
      resId: 'Mengikuti video asli (Tail Audio)',
      resEn: 'Follows source (Audio Tail)',
      bestId: 'Perbandingan metode arsip lama',
      bestEn: 'Comparing older archive methods',
      descId: 'Menyisipkan tail/recovery sample pada track audio. Metode ini cukup agresif dan berisiko tinggi terkena penghapusan atau pembatasan otomatis.',
      descEn: 'Injects tail/recovery samples into the audio track. Aggressive and carries high risk of automated removal or restriction.'
    },
    'zx-classic': {
      label: 'ZX Classic',
      risk: 'high',
      riskId: 'Rawan',
      riskEn: 'Risky',
      resId: 'Mengikuti video asli (Legacy)',
      resEn: 'Follows source (Legacy)',
      bestId: 'Pengujian kompatibilitas versi lama',
      bestEn: 'Legacy compatibility testing',
      descId: 'Mesin patcher bawaan ZX versi awal. Dipertahankan sebagai opsi pembanding; gunakan hanya untuk pengujian karena berpotensi terbaca sebagai file anomali.',
      descEn: 'Original ZX built-in patcher. Kept for comparison; use for testing only as it may be flagged as an anomalous container.'
    }
  };

  let wcMaxSide = 1080;
  let wcQuality = 'high';
  let wcTargetLufs = 'keep';

  function updateEngineInfo() {
    const sel = $('engineSelect');
    const badge = $('engRiskBadge');
    const desc = $('engDesc');
    const edRes = $('edRes');
    const edBest = $('edBest');
    const wcOpts = $('wcOpts');
    if (!sel || !badge || !desc) return;
    const engId = sel.value || 'faststart';
    const info = ENGINE_INFO[engId] || ENGINE_INFO['faststart'];
    badge.className = 'risk-badge ' + info.risk;
    badge.textContent = lang === 'id' ? info.riskId : info.riskEn;
    desc.textContent = lang === 'id' ? info.descId : info.descEn;
    if (edRes) edRes.textContent = lang === 'id' ? info.resId : info.resEn;
    if (edBest) edBest.textContent = lang === 'id' ? info.bestId : info.bestEn;
    if (wcOpts) wcOpts.classList.toggle('hidden', engId !== 'webcodecs');

    document.querySelectorAll('#engineGrid .eng-opt').forEach((btn) => {
      const isActive = btn.getAttribute('data-engine') === engId;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-checked', String(isActive));
    });
  }

  function selectEngine(engId) {
    const sel = $('engineSelect');
    if (!sel) return;
    sel.value = engId;
    updateEngineInfo();
  }

  function setStatus(kind, text) {
    const dot = $('statusDot');
    dot.className = 'dot' + (kind ? ' ' + kind : '');
    $('statusText').textContent = text;
  }

  function setChkStatus(kind, text) {
    const box = $('chkStatusBox');
    box.classList.remove('hidden');
    $('chkStatusDot').className = 'dot' + (kind ? ' ' + kind : '');
    $('chkStatusText').textContent = text;
  }

  function fmtCompactNum(n) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
    const num = Number(n);
    if (num >= 1_000_000) return (num / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (num >= 1_000) return (num / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(num);
  }

  function fmtDateShort(unixSec) {
    if (!unixSec) return null;
    try {
      const d = new Date(Number(unixSec) * 1000);
      return d.toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-US', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      });
    } catch {
      return null;
    }
  }

  function switchTab(tab) {
    const isPatcher = tab === 'patcher';
    $('tabPatcher').classList.toggle('active', isPatcher);
    $('tabChecker').classList.toggle('active', !isPatcher);
    $('tabPatcher').setAttribute('aria-selected', String(isPatcher));
    $('tabChecker').setAttribute('aria-selected', String(!isPatcher));
    $('viewPatcher').classList.toggle('hidden', !isPatcher);
    $('viewChecker').classList.toggle('hidden', isPatcher);
  }

  function applyLang() {
    const t = I18N[lang];
    document.documentElement.lang = lang;
    $('subtitle').textContent = t.subtitle;
    $('heroTitle').innerHTML = t.heroTitle;
    $('heroSub').textContent = t.heroSub;
    $('tabPatcher').textContent = t.tabPatcher;
    $('tabChecker').textContent = t.tabChecker;
    $('dropTitle').textContent = t.dropTitle;
    $('dropHint').textContent = t.dropHint;
    $('btnPick').textContent = t.pick;
    $('btnReset').textContent = t.reset;
    $('btnPatch').textContent = t.patchBtn;
    $('btnDownload').textContent = t.downloadBtn;
    $('guideTitle').textContent = t.guideTitle;
    $('btnStudio').textContent = t.studioBtn;
    $('stepsList').innerHTML = t.steps.map((s) => '<li>' + s + '</li>').join('');
    $('chkTitle').textContent = t.chkTitle;
    $('chkSub').textContent = t.chkSub;
    $('btnPasteUrl').textContent = t.paste;
    $('btnCheck').textContent = t.checkBtn;
    if ($('btnCopyCheck')) $('btnCopyCheck').textContent = t.copySummary;
    if ($('cVisNote')) $('cVisNote').textContent = t.visNote;
    if ($('engTitle')) $('engTitle').textContent = lang === 'id' ? 'Engine Pemrosesan' : 'Processing Engine';
    if ($('edLblRes')) $('edLblRes').textContent = lang === 'id' ? 'Resolusi Output' : 'Output Resolution';
    if ($('edLblBest')) $('edLblBest').textContent = lang === 'id' ? 'Cocok Untuk' : 'Best For';
    if ($('wcLblRes')) $('wcLblRes').textContent = lang === 'id' ? 'Resolusi' : 'Resolution';
    if ($('wcLblQual')) $('wcLblQual').textContent = lang === 'id' ? 'Kualitas' : 'Quality';
    if ($('wcLblAudio')) $('wcLblAudio').textContent = lang === 'id' ? 'Audio' : 'Audio';
    updateEngineInfo();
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
    } catch {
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
    } catch {}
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
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch {}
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
    } catch {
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

      const engId = $('engineSelect') ? $('engineSelect').value : 'faststart';
      const engInfo = ENGINE_INFO[engId] || ENGINE_INFO['faststart'];
      let outBytes = null;
      let modeLabel = engInfo.label;

      if (engId === 'faststart') {
        const fsApi = globalThis.ADJNFastStart;
        if (!fsApi || typeof fsApi.patchContainer !== 'function') throw new Error('Engine FastStart belum termuat.');
        const fsOut = fsApi.patchContainer(inputBytes, { movieTimescale: 1000 });
        outBytes = fsOut instanceof Uint8Array ? fsOut : (fsOut && fsOut.bytes ? fsOut.bytes : new Uint8Array(fsOut));
      } else if (engId === 'webcodecs') {
        const wcApi = globalThis.ADJNWebCodecs;
        const anApi = globalThis.ADJNAnalyzer;
        if (!wcApi || !wcApi.hasWebCodecsRuntime || !wcApi.hasWebCodecsRuntime()) {
          throw new Error(lang === 'id' ? 'Browser ini tidak mendukung WebCodecs GPU.' : 'This browser does not support WebCodecs GPU.');
        }
        const analysis = anApi ? anApi.analyzeMp4Container(inputBytes) : null;
        const plan = (anApi && analysis) ? anApi.evaluateResilienceAndPlan(analysis, { maxSide: wcMaxSide, quality: wcQuality }) : { targetMaxSide: wcMaxSide, quality: wcQuality };
        if (plan) {
          plan.maxSide = wcMaxSide;
          plan.quality = wcQuality;
        }
        const wcOptsObj = {
          targetLufs: wcTargetLufs === 'keep' ? 'keep' : Number(wcTargetLufs),
          maxSide: wcMaxSide,
          quality: wcQuality
        };
        const wcOut = await wcApi.transcodeClean(inputBytes, analysis, plan, wcOptsObj, (p) => {
          if (p && typeof p.progress === 'number') {
            setStatus('work', `${I18N[lang].patching} ${Math.round(p.progress * 100)}%`);
          }
        });
        outBytes = wcOut instanceof Uint8Array ? wcOut : (wcOut && wcOut.bytes ? wcOut.bytes : new Uint8Array(wcOut));
      } else if (engId === 'pro-v4') {
        const proApi = globalThis.AdjnProPatcher;
        if (!proApi || typeof proApi.patchAdjnProV2Mp4 !== 'function') throw new Error('Engine Pro V4 belum termuat.');
        const proOut = proApi.patchAdjnProV2Mp4(inputBytes, {});
        outBytes = proOut instanceof Uint8Array ? proOut : (proOut && proOut.bytes ? proOut.bytes : new Uint8Array(proOut));
      } else if (engId === 'v4-slsr') {
        if (typeof globalThis.patchSlSr !== 'function') throw new Error('Engine V4 SLSR belum termuat.');
        const v4Blob = await globalThis.patchSlSr(currentFile);
        outBytes = new Uint8Array(await v4Blob.arrayBuffer());
      } else if (engId === 'legacy-new') {
        const legApi = globalThis.FastStart;
        if (!legApi || typeof legApi.prepare !== 'function') throw new Error('Engine Legacy Tail belum termuat.');
        const legRes = legApi.prepare(inputBytes);
        outBytes = legRes && legRes.bytes ? legRes.bytes : (legRes instanceof Uint8Array ? legRes : new Uint8Array(legRes));
        if (legRes && legRes.report && legRes.report.containerMode) modeLabel = `Legacy Tail · ${legRes.report.containerMode}`;
      } else {
        const res = globalThis.ZxMp4Patcher.processAndReport(inputBytes);
        outBytes = res.bytes;
        if (res.report && res.report.containerMode) modeLabel = `ZX Classic · ${res.report.containerMode}`;
      }

      const blob = new Blob([outBytes], { type: 'video/mp4' });
      patchedUrl = URL.createObjectURL(blob);

      stateKey = 'done';
      setStatus('ok', I18N[lang].done);
      $('btnDownload').classList.remove('hidden');

      const outSize = globalThis.ZxMeta.fmt.size(outBytes.byteLength);
      $('reportBox').textContent = `ZX Engine · ${modeLabel} · ${outSize} · ${patchedName}`;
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

  // TikTok Checker
  async function runCheck(e) {
    if (e) e.preventDefault();
    const url = $('chkUrlInput').value.trim();
    if (!url) {
      setChkStatus('err', lang === 'id' ? 'Masukkan tautan TikTok terlebih dahulu.' : 'Please enter a TikTok URL first.');
      return;
    }

    $('btnCheck').disabled = true;
    $('chkResultCard').classList.add('hidden');
    setChkStatus('work', I18N[lang].checking);

    try {
      const resp = await fetch(`/api/check?url=${encodeURIComponent(url)}`);
      const data = await resp.json();
      if (!resp.ok || !data || !data.ok || !data.video) {
        throw new Error((data && data.error) || `HTTP ${resp.status}`);
      }

      const v = data.video;
      const tech = v.technical || {};
      const author = v.author || {};

      if (v.cover) {
        $('chkCover').src = v.cover;
        $('chkCover').classList.remove('hidden');
      } else {
        $('chkCover').classList.add('hidden');
      }

      $('chkAuthor').textContent = author.uniqueId ? `@${author.uniqueId}` : (author.nickname || '—');
      $('chkCaption').textContent = v.title || '—';

      const subParts = [];
      if (v.region) subParts.push(v.region);
      if (v.duration) subParts.push(`${v.duration}s`);
      const dt = fmtDateShort(v.createTime);
      if (dt) subParts.push(dt);
      $('chkSubmeta').textContent = subParts.length ? subParts.join(' · ') : 'TikTok Video';

      $('cRes').textContent = tech.width && tech.height ? `${tech.width}×${tech.height}` : '—';
      $('cFps').textContent = tech.fps ? `${tech.fps} fps` : '—';
      $('cBitrate').textContent = tech.bitrateMbps ? `${tech.bitrateMbps} Mbps` : '—';
      $('cCodec').textContent = tech.codec || '—';
      $('cSize').textContent = tech.fileSizeBytes ? globalThis.ZxMeta.fmt.size(tech.fileSizeBytes) : '—';
      $('cColor').textContent = tech.hdr ? (tech.colorInfo || 'HDR') : (tech.colorInfo || 'SDR');

      if (v.stats) {
        $('cPlays').textContent = fmtCompactNum(v.stats.plays);
        $('cLikes').textContent = fmtCompactNum(v.stats.likes);
        $('cComments').textContent = fmtCompactNum(v.stats.comments);
        $('cShares').textContent = fmtCompactNum(v.stats.shares);
        $('chkStatsRow').classList.remove('hidden');
      } else {
        $('chkStatsRow').classList.add('hidden');
      }

      const vis = v.visibility || {};
      const badge = $('cVisLabel');
      const chip = $('cVisChip');
      const isShadowban = vis.status === 'review';
      badge.textContent = isShadowban ? I18N[lang].visReview : I18N[lang].visPublic;
      badge.className = 'vis-badge' + (isShadowban ? ' danger' : '');
      if (chip) chip.textContent = isShadowban ? I18N[lang].visChipReview : I18N[lang].visChipPublic;
      $('cVisNote').textContent = I18N[lang].visNote;

      lastCheckSummary = [
        `Akun: ${$('chkAuthor').textContent}`,
        `Resolusi: ${$('cRes').textContent}`,
        `FPS: ${$('cFps').textContent}`,
        `Bitrate: ${$('cBitrate').textContent}`,
        `Codec: ${$('cCodec').textContent}`,
        `Ukuran: ${$('cSize').textContent}`,
        `Warna: ${$('cColor').textContent}`,
        `Status: ${badge.textContent}`
      ].join(' | ');

      $('chkStatusBox').classList.add('hidden');
      $('chkResultCard').classList.remove('hidden');
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      setChkStatus('err', msg);
    } finally {
      $('btnCheck').disabled = false;
    }
  }

  async function pasteUrl() {
    try {
      const txt = await navigator.clipboard.readText();
      if (txt) $('chkUrlInput').value = txt.trim();
    } catch {
      $('chkUrlInput').focus();
    }
  }

  async function copyCheckSummary() {
    if (!lastCheckSummary) return;
    try {
      await navigator.clipboard.writeText(lastCheckSummary);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = lastCheckSummary;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
    }
    const btn = $('btnCopyCheck');
    if (btn) {
      btn.textContent = I18N[lang].summaryCopied;
      setTimeout(() => { btn.textContent = I18N[lang].copySummary; }, 1600);
    }
  }

  // Events
  $('tabPatcher').addEventListener('click', () => switchTab('patcher'));
  $('tabChecker').addEventListener('click', () => switchTab('checker'));
  $('btnLangId').addEventListener('click', () => { lang = 'id'; applyLang(); });
  $('btnLangEn').addEventListener('click', () => { lang = 'en'; applyLang(); });
  $('btnPick').addEventListener('click', (e) => { e.stopPropagation(); $('fileInput').click(); });
  $('dropZone').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', (e) => handleFile(e.target.files[0]));
  $('btnReset').addEventListener('click', resetAll);
  document.querySelectorAll('#engineGrid .eng-opt').forEach((btn) => {
    btn.addEventListener('click', () => selectEngine(btn.getAttribute('data-engine')));
  });
  document.querySelectorAll('#wcResGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      wcMaxSide = Number(btn.getAttribute('data-val')) || 1080;
      document.querySelectorAll('#wcResGroup .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  document.querySelectorAll('#wcQualGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      wcQuality = btn.getAttribute('data-val') || 'high';
      document.querySelectorAll('#wcQualGroup .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  document.querySelectorAll('#wcAudioGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      wcTargetLufs = btn.getAttribute('data-val') || 'keep';
      document.querySelectorAll('#wcAudioGroup .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  $('btnPatch').addEventListener('click', runPatch);
  $('btnDownload').addEventListener('click', downloadPatched);

  // Checker events
  $('checkerForm').addEventListener('submit', runCheck);
  $('btnPasteUrl').addEventListener('click', pasteUrl);
  if ($('btnCopyCheck')) $('btnCopyCheck').addEventListener('click', copyCheckSummary);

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
