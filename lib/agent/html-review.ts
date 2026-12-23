import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import type { HtmlReviewIssue, HtmlReviewPort } from '@/packages/contracts/agent-html-review';
import type { CreativeVisualReviewer } from '@/packages/contracts/creative-review-visual';
import { reviewCreativeBrief } from '@/lib/creative-review/visual-evidence';
import { buildChatFilePreviewContent } from '@/lib/chat-file-preview';
import { checkTranslation } from './html-translation';
import { browserExecutable } from './browser-executable';

// Never give generated scripts a host origin, network, persistent profile, downloads or Node bindings.
const isolation = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'">`;

function browserEnvironment() {
  const env: Record<string, string> = {};
  for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'PATH']) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

async function capture(html: string, animation: boolean, parent: AbortSignal) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(15_000)]);
  signal.throwIfAborted();
  const executablePath = browserExecutable();
  if (!executablePath) return null;
  const { launch } = await import('puppeteer-core');
  const browser = await launch({
    executablePath, pipe: true, headless: true, signal, env: browserEnvironment(),
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    timeout: 7_000, protocolTimeout: 5_000, downloadBehavior: { policy: 'deny' },
    args: ['--disable-extensions', '--disable-background-networking', '--disable-sync', '--disable-quic',
      '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 960, height: 600, deviceScaleFactor: 1 });
    await page.setOfflineMode(true);
    await page.setRequestInterception(true);
    let scriptError = false;
    page.on('request', (request) => {
      const allowed = /^(?:about:|data:|blob:)/iu.test(request.url());
      void (allowed ? request.continue() : request.abort('blockedbyclient')).catch(() => undefined);
    });
    page.on('pageerror', () => { scriptError = true; });
    page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => undefined); });
    const source = isolation + buildChatFilePreviewContent(html);
    await page.evaluate((src) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.style.cssText = 'position:fixed;inset:0;border:none;width:100%;height:100%';
      frame.srcdoc = src;
      document.body.append(frame);
    }, source);
    await page.waitForFrame((frame) => frame.url() === 'about:srcdoc', { timeout: 3_000, signal });
    const samples: Buffer[] = [];
    for (const wait of animation ? [100, 391, 711] : [350]) {
      await delay(wait, undefined, { signal });
      samples.push(Buffer.from(await page.screenshot({ type: 'png' })));
    }
    signal.throwIfAborted();
    return { samples, scriptError };
  } finally {
    await browser.close().catch(() => browser.process()?.kill());
  }
}

/** A thumbnail comparison avoids treating PNG metadata or subpixel compression noise as animation. */
function changed(previous: Buffer, current: Buffer) {
  let differences = 0;
  for (let i = 0; i < current.length; i += 1) {
    if (Math.abs(current[i] - previous[i]) > 8 && ++differences >= 12) return true;
  }
  return false;
}

export function createHtmlReviewer(visualReviewer?: CreativeVisualReviewer): HtmlReviewPort {
  return async ({ html, brief, animation, signal }) => {
    signal.throwIfAborted();
    const result = await capture(html, animation, signal).catch(() => null);
    signal.throwIfAborted();
    if (!result) return { runtime: 'unknown', motion: animation ? 'unknown' : 'not-requested', visual: 'unknown', issues: [] };
    const { samples, scriptError } = result;
    const thumbnails = await Promise.all(samples.map((sample) => sharp(sample).resize(320, 200).removeAlpha().raw().toBuffer()));
    const blank = thumbnails.every((rgb) => !rgb.some((value, i) => Math.abs(value - rgb[i % 3]) > 4));
    const moving = thumbnails.some((sample, i) => i > 0 && changed(thumbnails[i - 1], sample));
    const issues: HtmlReviewIssue[] = [];
    if (scriptError) issues.push('script-error');
    if (blank) issues.push('blank-frame');
    if (animation && !moving && !blank) issues.push('still-frame');
    const translation = animation && !issues.length ? checkTranslation(brief, thumbnails, 320, 200) : undefined;
    if (translation?.status === 'fail') issues.push('wrong-direction');
    // Only collapse to one appearance check after matching the subject across all three frames.
    const appearance = translation?.status === 'pass' ? translation.appearance : undefined;
    const frames = appearance ? [samples[1]] : samples;
    const visual = !issues.length ? await reviewCreativeBrief({
      mediaKind: frames.length > 1 ? 'video' : 'image', dimension: 'brief_visual_compliance', brief: appearance ?? brief, signal, visualReviewer,
      loadFrames: () => Promise.all(frames.map(async (sample, i) => {
        const jpeg = await sharp(sample).resize({ width: frames.length > 1 ? 288 : 352 }).jpeg({ quality: 80 }).toBuffer();
        return { dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`, location: `HTML 预览帧 ${appearance ? 2 : i + 1}` };
      })),
    }) : undefined;
    signal.throwIfAborted();
    if (visual?.status === 'fail') issues.push('visual-mismatch');
    return { runtime: blank || scriptError ? 'fail' : 'pass', motion: !animation ? 'not-requested' : moving ? 'pass' : 'fail',
      ...(translation ? { direction: translation.status } : {}), visual: visual?.status ?? 'unknown', issues };
  };
}
