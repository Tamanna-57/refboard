// Records a MediaStream (a captured tab) and picks key frames of one area.
//
// Smoothness: the video is encoded by Chrome's own MediaRecorder straight from
// the captured track (a steady 30 fps, see recStart in offscreen.js), with no
// JavaScript touching individual frames. Key frames are grabbed separately from a clone of
// the track every 150ms, cropped to the area the user drew; that work can never
// delay the video. Used by the offscreen document (needs a window context).

const GRAB_EVERY_MS = 150;
const MAX_KEY_FRAMES = 16;
const FRAME_WIDTH = 1280;

const even = (n) => Math.max(0, Math.floor(n / 2) * 2);

async function blobToDataUrl(blob) {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(blob);
  });
}

// 16×16 grayscale fingerprint of one area of a frame, to measure how different two frames look.
function fingerprint(bitmap, crop) {
  const c = new OffscreenCanvas(16, 16);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, 16, 16);
  const d = ctx.getImageData(0, 0, 16, 16).data;
  const out = new Uint8Array(256);
  for (let i = 0; i < 256; i++) out[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
  return out;
}

const difference = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
};

async function cropToJpeg(bitmap, crop, width = FRAME_WIDTH) {
  const ratio = Math.min(1, width / crop.width);
  const c = new OffscreenCanvas(Math.round(crop.width * ratio), Math.round(crop.height * ratio));
  c.getContext('2d').drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, c.width, c.height);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
}

// Grabs the latest frame of a track as an ImageBitmap (ImageCapture, or a
// MediaStreamTrackProcessor that keeps only the newest frame).
function frameGrabber(track) {
  if ('ImageCapture' in self) {
    const ic = new ImageCapture(track);
    return { grab: () => ic.grabFrame(), close: () => track.stop() };
  }
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
  let latest = null;
  let open = true;
  (async () => {
    while (open) {
      const { value, done } = await reader.read();
      if (done) break;
      latest?.close();
      latest = value;
    }
  })();
  return {
    grab: async () => {
      if (!latest) throw new Error('no frame yet');
      return createImageBitmap(latest);
    },
    close: () => {
      open = false;
      latest?.close();
      reader.cancel().catch(() => {});
      track.stop();
    },
  };
}

// The first and last frames, every labelled frame (click steps), then the frames
// that changed most, in time order.
export function pickKeyFrames(candidates, max = MAX_KEY_FRAMES) {
  if (candidates.length <= max) return candidates;
  const first = candidates[0];
  const last = candidates[candidates.length - 1];
  const labelled = candidates.slice(1, -1).filter((c) => c.label).slice(0, max - 2);
  const middle = candidates.slice(1, -1).filter((c) => !c.label).sort((a, b) => b.diff - a.diff).slice(0, Math.max(0, max - 2 - labelled.length));
  return [first, ...[...labelled, ...middle].sort((a, b) => a.t - b.t), last];
}

// For each click (in recorder time): the frame just before it, one while things
// move (~250ms after) and one after it settles (~900ms after).
export function labelClickSteps(candidates, clicks) {
  const nearest = (t, from, to) => candidates.filter((c) => c.t >= from && c.t <= to).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  for (const click of clicks.slice(0, 3)) {
    const what = click.text ? `"${click.text.slice(0, 24)}"` : 'click';
    const before = [...candidates].reverse().find((c) => c.t <= click.t && !c.label);
    const during = nearest(click.t + 250, click.t + 60, click.t + 600);
    const after = nearest(click.t + 900, click.t + 600, click.t + 2000);
    if (before) before.label = `before ${what}`;
    if (during && !during.label) during.label = `during ${what}`;
    if (after && !after.label) after.label = `after ${what}`;
  }
}

export async function contactSheet(frames) {
  const bitmaps = await Promise.all(frames.map((f) => createImageBitmap(f.blob)));
  const cols = frames.length <= 4 ? frames.length : frames.length <= 9 ? 3 : 4;
  const rows = Math.ceil(frames.length / cols);
  const cellW = 480;
  const cellH = Math.round(cellW * (bitmaps[0].height / bitmaps[0].width));
  const gap = 8;
  const c = new OffscreenCanvas(cols * cellW + (cols + 1) * gap, rows * cellH + (rows + 1) * gap);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  bitmaps.forEach((bmp, i) => {
    const x = gap + (i % cols) * (cellW + gap);
    const y = gap + Math.floor(i / cols) * (cellH + gap);
    ctx.drawImage(bmp, x, y, cellW, cellH);
    const label = `${i + 1} · ${(frames[i].t / 1000).toFixed(1)}s${frames[i].label ? ` · ${frames[i].label}` : ''}`;
    ctx.font = '600 15px system-ui, sans-serif';
    const w = ctx.measureText(label).width + 16;
    ctx.fillStyle = 'rgba(23,16,31,.85)';
    ctx.beginPath();
    ctx.roundRect(x + 8, y + 8, w, 24, 12);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(label, x + 16, y + 25);
  });
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
}

// onLimit: the maximum length was reached. onEnded: the stream ended by itself
// (the tab was closed, or Chrome stopped the capture).
export function startRecording(stream, rect, viewport, { maxMs = 60000, onLimit, onEnded } = {}) {
  const [track] = stream.getVideoTracks();
  // H.264 (usually hardware-encoded) first, then VP8, which is much lighter than VP9.
  const mime = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  // Listen from the start: when the stream ends, the recorder stops on its own,
  // and a listener added later would wait forever.
  const recorderStopped = new Promise((resolve) => recorder.addEventListener('stop', resolve, { once: true }));
  track.addEventListener('ended', () => onEnded?.(), { once: true });
  recorder.start(1000);
  const started = performance.now();
  const startedAt = Date.now(); // wall clock, to line clicks recorded in the page up with frames

  const grabber = frameGrabber(track.clone());
  const candidates = [];
  let crop = null;
  let size = null;
  let videoSize = null;
  let lastKept = null;
  let busy = null;
  let stopped = false;

  const tick = () => {
    if (busy || stopped) return;
    busy = (async () => {
      const t = Math.round(performance.now() - started);
      const bmp = await grabber.grab();
      try {
        if (!crop) {
          const sx = bmp.width / viewport.width;
          const sy = bmp.height / viewport.height;
          const x = Math.max(0, Math.round(rect.x * sx));
          const y = Math.max(0, Math.round(rect.y * sy));
          crop = { x, y, width: Math.max(2, Math.min(bmp.width - x, Math.round(rect.width * sx))), height: Math.max(2, Math.min(bmp.height - y, Math.round(rect.height * sy))) };
          size = { width: crop.width, height: crop.height };
          videoSize = { width: bmp.width, height: bmp.height };
        }
        const fp = fingerprint(bmp, crop);
        const diff = lastKept ? difference(fp, lastKept.fp) : 255;
        // Keep a frame when the area looks different, or at least every 0.8s.
        if (!lastKept || diff > 2 || t - lastKept.t >= 800) {
          // Encode in the background so the next grab isn't delayed.
          const c = { t, diff, fp, blob: cropToJpeg(bmp, crop).finally(() => bmp.close()) };
          candidates.push(c);
          lastKept = c;
          if (candidates.length > 120) candidates.splice(1 + Math.floor(Math.random() * 118), 1);
        } else bmp.close();
      } catch (err) {
        bmp.close();
        throw err;
      }
    })()
      .catch(() => {})
      .finally(() => (busy = null));
  };
  const timer = setInterval(tick, GRAB_EVERY_MS);
  tick();
  const limit = setTimeout(() => onLimit?.(), maxMs);

  // Ends the capture (last frame, end of the video) without the slower work that
  // follows. Called before Refboard shows anything on the page, so its own
  // "Saving recording…" message never ends up in the video or the last key frame.
  let halting = null;
  let duration = null;
  const halt = () => {
    halting ||= (async () => {
      clearTimeout(limit);
      clearInterval(timer);
      tick(); // one last frame
      await busy;
      stopped = true;
      duration = Math.round(performance.now() - started);
      if (recorder.state !== 'inactive') recorder.stop();
      await recorderStopped;
      grabber.close();
      stream.getTracks().forEach((t) => t.stop());
    })();
    return halting;
  };

  return {
    mime,
    startedAt,
    halt,
    // clicks: [{ t, text }] in this recording's time, to keep before/during/after frames.
    async stop({ clicks = [] } = {}) {
      await halt();
      labelClickSteps(candidates, clicks);
      const keys = pickKeyFrames(candidates);
      const frames = await Promise.all(keys.map(async (k) => {
        const blob = await k.blob;
        return { t: k.t, blob, image: await blobToDataUrl(blob), ...(k.label ? { label: k.label } : {}) };
      }));
      const sheet = frames.length ? await contactSheet(frames) : null;
      return {
        video: new Blob(chunks, { type: mime.split(';')[0] }),
        videoType: mime.split(';')[0],
        duration,
        size,
        videoSize,
        frames: frames.map(({ t, image, label }) => ({ t, image, ...(label ? { label } : {}) })),
        contactSheet: sheet ? await blobToDataUrl(sheet) : null,
      };
    },
    // Throws the recording away (used when starting it failed half way).
    cancel() {
      clearTimeout(limit);
      clearInterval(timer);
      stopped = true;
      if (recorder.state !== 'inactive') recorder.stop();
      grabber.close();
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}
