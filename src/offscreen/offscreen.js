// Hidden offscreen document. The service worker can't record video or use the
// File System Access API reliably, so it hands that work to this page.

import { savePin, getPinFull, uid } from '../lib/db.js';
import { syncPin, removePinFiles } from '../lib/fsstore.js';
import { pinPaths } from '../lib/paths.js';
import { startRecording } from '../lib/recorder.js';
import { analyzeMotion } from '../lib/motion.js';
import { thumbnail, toBlob } from '../lib/images.js';

let session = null; // { recording, meta, rect }

const MAX_CAPTURE_PX = 1920;
const CAPTURE_FPS = 30;

const handlers = {
  async recStart({ streamId, rect, viewport, meta, maxMs }) {
    if (session) throw new Error('A recording is already running.');
    // Every captured frame is copied out of the tab and encoded while the page is
    // animating, so capture costs the page frame rate. At a Retina screen's full
    // 2880×1800 and up to 60 fps, the page itself dropped to ~22 fps and the video
    // came out uneven. So: at most 1920 px on the long side (never more than the
    // tab's real pixels), and a steady 30 fps, which keeps every frame evenly spaced.
    const longSide = Math.max(viewport.width, viewport.height);
    const scale = Math.min(viewport.dpr || 1, 2, MAX_CAPTURE_PX / longSide);
    const width = Math.round(viewport.width * scale);
    const height = Math.round(viewport.height * scale);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId, maxWidth: width, maxHeight: height, minFrameRate: CAPTURE_FPS, maxFrameRate: CAPTURE_FPS } },
    });
    const recording = startRecording(stream, rect, viewport, {
      maxMs,
      onLimit: () => chrome.runtime.sendMessage({ type: 'recStop', reason: 'limit' }).catch(() => {}),
      // The tab was closed or the capture ended: save what was recorded.
      onEnded: () => chrome.runtime.sendMessage({ type: 'recStop', reason: 'ended' }).catch(() => {}),
    });
    session = { recording, meta, rect };
    return { ok: true };
  },

  // Stop capturing now; recStop does the rest (key frames, analysis, saving).
  async recHalt() {
    await session?.recording.halt();
    return { ok: !!session };
  },

  async recStop({ motion, note }) {
    if (!session) throw new Error('No recording is running.');
    const { recording, meta, rect } = session;
    session = null;
    // Clicks were timed in the page, from when its motion sampler started.
    const offset = motion?.startedAt ? motion.startedAt - recording.startedAt : 0;
    const clicks = (motion?.events || []).filter((e) => e.type === 'click').map((e) => ({ t: e.t + offset, text: e.text }));
    const result = await recording.stop({ clicks });
    const analysis = analyzeMotion(motion);
    const pin = {
      id: uid(),
      createdAt: Date.now(),
      kind: 'recording',
      ...meta,
      note: note || '',
      categories: ['Animation'],
      tags: [],
      designMd: null,
      image: null,
      thumb: result.contactSheet ? await thumbnail(result.contactSheet) : null,
      video: result.video,
      videoType: result.videoType,
      duration: result.duration,
      frames: result.frames,
      contactSheet: result.contactSheet,
      region: { ...rect, ...result.size },
      videoSize: result.videoSize,
      motion,
      motionAnalysis: analysis,
    };
    await savePin(pin);
    chrome.runtime.sendMessage({ type: 'pinsChanged' }).catch(() => {});
    return { ok: true, id: pin.id, effects: analysis.effects.length, frames: result.frames.length, seconds: Math.round(result.duration / 100) / 10 };
  },

  // Throws away a recording whose start failed half way.
  async recCancel() {
    session?.recording.cancel();
    session = null;
    return { ok: true };
  },

  async recActive() {
    return { active: !!session };
  },

  // The service worker can't make blob: URLs, which chrome.downloads needs for big
  // files (data: URLs over 2MB are rejected). Make them here, one per file.
  async blobUrls({ id }) {
    const pin = await getPinFull(id);
    if (!pin) return { urls: [] };
    const paths = pinPaths(pin);
    const urls = [];
    const add = async (rel, src) => src && urls.push({ rel, url: URL.createObjectURL(await toBlob(src)) });
    if (paths.screenshot) await add(paths.screenshot, pin.image);
    if (paths.video) await add(paths.video, pin.video);
    for (let i = 0; i < (paths.frames || []).length; i++) await add(paths.frames[i], pin.frames[i]?.image);
    if (paths.contactSheet) await add(paths.contactSheet, pin.contactSheet);
    return { urls };
  },

  async revoke({ urls }) {
    setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 5000);
    return { ok: true };
  },

  async syncPin({ id }) {
    return { ok: true, synced: await syncPin(id) };
  },

  async removePinFiles({ pin }) {
    await removePinFiles(pin);
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return false;
  const handler = handlers[msg.type];
  if (!handler) return false;
  handler(msg)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
  return true;
});
