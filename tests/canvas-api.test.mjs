import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const api = createTsRequire(process.cwd())('./lib/canvas/api');

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: new Headers({ 'content-type': 'application/json' }), async json() { return body; } };
}

function binaryResponse(type = 'image/png') {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': type }),
    async blob() { return new Blob([new Uint8Array([1])], { type }); },
  };
}

/* asDataUrl 用 FileReader 把 blob 转成 data URL；单测里只需要它回调 onload。 */
async function withFileReader(callback) {
  const original = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      queueMicrotask(() => {
        this.result = `data:${blob?.type || 'image/png'};base64,ARCHIVED`;
        this.onload?.();
      });
    }
  };
  try { return await callback(); } finally { globalThis.FileReader = original; }
}

async function withFetch(handler, callback) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await callback(); } finally { globalThis.fetch = original; }
}

function withImageCanvas(options = {}) {
  const originalImage = globalThis.Image;
  const originalDocument = globalThis.document;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;
  const canvasSizes = [];
  const encodedTypes = [];
  const width = options.width || 1200;
  const height = options.height || 800;
  const outputBytes = options.outputBytes || 1024;

  class MockImage {
    naturalWidth = width;
    naturalHeight = height;
    width = width;
    height = height;
    onload;
    onerror;

    set src(value) {
      this._src = value;
      queueMicrotask(() => this.onload?.());
    }
  }

  globalThis.URL.createObjectURL = () => 'blob:canvas-test';
  globalThis.URL.revokeObjectURL = () => {};
  globalThis.Image = MockImage;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const canvas = {
        width: 0,
        height: 0,
        getContext() {
          return {
            imageSmoothingEnabled: false,
            imageSmoothingQuality: 'low',
            clearRect() {},
            drawImage() {},
            getImageData() {
              return { data: new Uint8ClampedArray([255, 255, 255, options.transparent ? 0 : 255]) };
            },
          };
        },
        toBlob(callback, type) {
          encodedTypes.push(type);
          if (options.failEncoding || (type === 'image/webp' && options.webpUnsupported)) {
            callback(null);
            return;
          }
          callback(new Blob([new Uint8Array(outputBytes)], { type }));
        },
        toDataURL(type) {
          encodedTypes.push(type);
          return `data:${type};base64,AA==`;
        },
      };
      canvasSizes.push(canvas);
      return canvas;
    },
  };

  return {
    canvasSizes,
    encodedTypes,
    restore() {
      globalThis.Image = originalImage;
      if (originalDocument === undefined) delete globalThis.document;
      else globalThis.document = originalDocument;
      globalThis.URL.createObjectURL = originalCreateObjectUrl;
      globalThis.URL.revokeObjectURL = originalRevokeObjectUrl;
    },
  };
}

function imageFile(name, type, size = 1) {
  return new File([new ArrayBuffer(size)], name, { type, lastModified: 123 });
}

test('canvas image generation follows SANMAO response protocol', async () => {
  let request;
  const result = await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [{ url: '/api/storage/file?name=generated.png' }] });
  }, () => api.generateCanvasImage({ prompt: '紫色云海', model: 'image-model', count: 2, aspect: '16:9', imageOperation: 'generate' }));

  assert.deepEqual(result.images, [{ url: '/api/storage/file?name=generated.png' }]);
  assert.equal(request.input, '/api/generate');
  assert.deepEqual(JSON.parse(request.options.body), {
    source: 'canvas', imageOperation: 'generate', prompt: '紫色云海', model: 'image-model', count: 2, aspectRatio: '16:9',
    quality: '自动', references: [], referenceImages: [],
  });
});

test('canvas masked outpaint sends a provider mask and a separate local preservation mask', async () => {
  let request;
  const source = 'data:image/png;base64,SOURCE';
  const providerMask = 'data:image/png;base64,EDIT';
  const preservationMask = 'data:image/png;base64,PROTECT';
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [] });
  }, () => api.generateCanvasImage({
    imageOperation: 'edit',
    prompt: '补全扩展区域',
    model: 'gpt-image-2.6-sunburst',
    maskUrl: providerMask,
    preservationMaskUrl: preservationMask,
    references: [{ url: source, name: '扩图底图' }],
  }));

  const body = JSON.parse(request.options.body);
  assert.equal(request.input, '/api/generate');
  assert.equal(body.imageOperation, 'edit');
  assert.equal(body.mask, providerMask);
  assert.equal(body.preservationMask, preservationMask);
  assert.deepEqual(body.references, [source]);
});

test('canvas image generation preserves Cangyuan counts up to ten', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [] });
  }, () => api.generateCanvasImage({
    prompt: '多张图片',
    model: 'nano-banana2.1',
    count: 10,
    imageOperation: 'generate',
  }));

  assert.equal(request.input, '/api/generate');
  assert.equal(JSON.parse(request.options.body).count, 10);
});

test('canvas image generation forwards model-specific image controls without renaming them', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [] });
  }, () => api.generateCanvasImage({
    prompt: '可复现的图像',
    model: 'flux-3-klein',
    imageOperation: 'generate',
    resolution: '4K',
    seed: 'seed-42',
    enablePromptExpansion: false,
  }));

  assert.equal(request.input, '/api/generate');
  const payload = JSON.parse(request.options.body);
  assert.equal(payload.resolution, '4K');
  assert.equal(payload.seed, 'seed-42');
  assert.equal(payload.enablePromptExpansion, false);
});

test('canvas image generation includes saved project style and constraints in its prompt', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [{ url: '/generated-project-image.png' }] });
  }, () => api.generateCanvasImage({
    prompt: '雨后的老街',
    imageOperation: 'generate',
    projectBrief: { style: '水彩绘本', audience: '亲子读者', constraints: '不出现文字' },
  }));

  const payload = JSON.parse(request.options.body);
  assert.equal(request.input, '/api/generate');
  assert.equal(payload.prompt, [
    '雨后的老街',
    '',
    '【项目创作简报】',
    '风格：水彩绘本',
    '受众：亲子读者',
    '约束：不出现文字',
    '请将以上信息作为本项目图片创作的一致性参考；若与本次提示词冲突，以本次提示词为准。',
  ].join('\n'));
});

test('canvas image generation includes the project intent before shared style context', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [{ url: '/generated-intent-image.png' }] });
  }, () => api.generateCanvasImage({
    prompt: '咖啡馆外景',
    imageOperation: 'generate',
    projectBrief: { intent: '为春季上新制作主视觉', style: '清透自然', audience: '', constraints: '' },
  }));
  const payload = JSON.parse(request.options.body);
  assert.match(payload.prompt, /创作意图：为春季上新制作主视觉/);
  assert.match(payload.prompt, /风格：清透自然/);
});

test('canvas image generation forwards the preflight operation metadata', async () => {
  let request;
  const intentPreview = {
    operation: 'generate',
    classifierStatus: 'fallback',
    classifierMs: 12,
  };
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [{ url: '/generated.png' }] });
  }, () => api.generateCanvasImage({
    taskId: 'task-preflight-1',
    imageOperation: 'generate',
    intentPreview,
    prompt: 'create a new image',
  }));

  assert.equal(request.input, '/api/generate');
  const payload = JSON.parse(request.options.body);
  assert.equal(payload.imageOperation, 'generate');
  assert.deepEqual(payload.imageIntentPreview, intentPreview);
});

test('canvas image generation sends the explicit image operation for references', async () => {
  const mocks = withImageCanvas({ width: 1200, height: 800 });
  try {
    let request;
    await withFetch(async (input, options) => {
      request = { input, options };
      return jsonResponse({ images: [{ url: '/generated.png' }] });
    }, () => api.generateCanvasImage({
      prompt: '生成山东版本',
      model: 'image-model',
      imageOperation: 'generate',
      references: [{ url: 'data:image/png;base64,reference', name: 'visual reference' }],
    }));

    const payload = JSON.parse(request.options.body);
    assert.equal(payload.imageOperation, 'generate');
    assert.equal(payload.references.length, 1);
    assert.equal(payload.referenceImages.length, 1);
  } finally {
    mocks.restore();
  }
});

test('canvas image generation rejects excess references before sending a request', async () => {
  let requestCount = 0;
  await assert.rejects(
    withFetch(async () => {
      requestCount += 1;
      return jsonResponse({ images: [] });
    }, () => api.generateCanvasImage({
      prompt: 'too many references',
      imageOperation: 'auto',
      references: Array.from({ length: 17 }, (_, index) => ({ url: `/image-${index + 1}.png` })),
    })),
    /最多 16 张/,
  );
  assert.equal(requestCount, 0);
});

test('canvas image generation rejects an unreadable reference before sending a request', async () => {
  let requestCount = 0;
  await assert.rejects(
    withFetch(async () => {
      requestCount += 1;
      return jsonResponse({ images: [] });
    }, () => api.generateCanvasImage({
      prompt: 'preserve the source image',
      imageOperation: 'auto',
      references: [{ url: '' }],
    })),
    /有图片参考无法读取/,
  );
  assert.equal(requestCount, 0);
});

test('accepted image-task recovery preserves the server-classified operation', async () => {
  const mocks = withImageCanvas();
  try {
    let calls = 0;
    const result = await withFetch(async input => {
      calls += 1;
      if (String(input) === '/api/generate') throw new Error('connection lost after submission');
      return jsonResponse({ log: { status: 'success', imageUrls: ['/recovered.png'], operation: 'edit' } });
    }, () => api.generateCanvasImage({
      taskId: 'image-task-1',
      prompt: '调整连线参考图',
      imageOperation: 'auto',
      references: [{ url: 'data:image/png;base64,reference' }],
    }));
    assert.equal(calls, 2);
    assert.deepEqual(result.images, [{ url: '/recovered.png' }]);
    assert.equal(result.operation, 'edit');
  } finally {
    mocks.restore();
  }
});

test('canvas image generation only sends a mask when one is present', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [{ url: '/generated.png' }] });
  }, () => api.generateCanvasImage({
    prompt: '局部修改',
    model: 'image-model',
    imageOperation: 'edit',
    maskUrl: 'data:image/png;base64,mask',
  }));

  const payload = JSON.parse(request.options.body);
  assert.equal(payload.mask, 'data:image/png;base64,mask');
  assert.equal('maskUrl' in payload, false);
});

test('canvas upload keeps small images and videos unchanged', async () => {
  const mocks = withImageCanvas({ width: 1200, height: 800 });
  try {
    const image = imageFile('small.png', 'image/png', 1024);
    const imageResult = await api.optimizeCanvasUploadFile(image);
    assert.equal(imageResult.file, image);
    assert.equal(imageResult.changed, false);
    assert.equal(mocks.canvasSizes.length, 0);

    const video = imageFile('clip.mp4', 'video/mp4', 1024);
    const videoResult = await api.optimizeCanvasUploadFile(video);
    assert.equal(videoResult.file, video);
    assert.equal(videoResult.changed, false);
  } finally {
    mocks.restore();
  }
});

test('pixel-preserving canvas uploads keep oversized PNG bytes without encoding', async () => {
  const mocks = withImageCanvas({ width: 6144, height: 4096, failEncoding: true });
  try {
    const source = imageFile('outpaint-original.png', 'image/png', api.CANVAS_IMAGE_MAX_BYTES + 1);
    let request;
    const asset = await withFetch(async (input, options) => {
      request = { input, options };
      return jsonResponse({ id: 'protected', kind: 'image', url: '/protected.png', mime: 'image/png', size: source.size });
    }, () => api.uploadCanvasAsset(source, { preservePixels: true }));
    assert.equal(request.input, '/api/canvas/assets');
    assert.equal(request.options.body, source);
    assert.equal(request.options.headers['Content-Type'], 'image/png');
    assert.equal(request.options.headers['X-File-Name'], 'outpaint-original.png');
    assert.equal(asset.optimized, false);
    assert.equal(asset.originalSize, source.size);
    assert.equal(asset.uploadedSize, source.size);
    assert.deepEqual(mocks.canvasSizes, []);
    assert.deepEqual(mocks.encodedTypes, []);
  } finally {
    mocks.restore();
  }
});

test('pixel-preserving canvas uploads reject the 100 MB hard limit before sending', async () => {
  const mocks = withImageCanvas({ failEncoding: true });
  try {
    const source = imageFile('too-large.png', 'image/png', 100 * 1024 * 1024 + 1);
    let uploads = 0;
    await assert.rejects(() => withFetch(async () => {
      uploads += 1;
      return jsonResponse({});
    }, () => api.uploadCanvasAsset(source, { preservePixels: true })), /超过 100MB/);
    assert.equal(uploads, 0);
    assert.deepEqual(mocks.canvasSizes, []);
    assert.deepEqual(mocks.encodedTypes, []);
  } finally {
    mocks.restore();
  }
});

test('portable project package images upload their original bytes into destination storage', async () => {
  const originalFetch = globalThis.fetch;
  const uploads = [];
  const images = [
    { id: 'image-1', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
    { id: 'image-2', dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
  ];
  const result = await withFetch(async (input, options) => {
    if (String(input).startsWith('data:')) return originalFetch(input, options);
    const body = options.body;
    uploads.push({ input, options, bytes: new Uint8Array(await body.arrayBuffer()) });
    return jsonResponse({
      id: `destination-${uploads.length}`,
      kind: 'image',
      name: `project-image-${uploads.length}`,
      url: `/api/storage/file?name=destination-${uploads.length}.png`,
      storageKey: `images/destination-${uploads.length}.png`,
      mime: options.headers['Content-Type'],
      size: body.size,
    });
  }, () => api.uploadCanvasProjectPackageImages(images));

  assert.equal(uploads.length, 2);
  assert.deepEqual(uploads.map((item) => item.input), ['/api/canvas/assets', '/api/canvas/assets']);
  assert.deepEqual(uploads.map((item) => item.options.headers['Content-Type']), ['image/png', 'image/svg+xml']);
  assert.deepEqual(uploads.map((item) => item.options.headers['X-File-Name']), [
    'project-image-image-1.png',
    'project-image-image-2.svg',
  ]);
  assert.deepEqual([...uploads[0].bytes], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.deepEqual([...uploads[1].bytes], [60, 115, 118, 103, 62, 60, 47, 115, 118, 103, 62]);
  assert.deepEqual([...result.entries()], [
    ['image-1', { url: '/api/storage/file?name=destination-1.png', storageKey: 'images/destination-1.png' }],
    ['image-2', { url: '/api/storage/file?name=destination-2.png', storageKey: 'images/destination-2.png' }],
  ]);
});

test('portable project package validates every image before writing any asset', async () => {
  const originalFetch = globalThis.fetch;
  const uploads = [];
  await assert.rejects(() => withFetch(async (input, options) => {
    if (String(input).startsWith('data:')) return originalFetch(input, options);
    uploads.push(input);
    return jsonResponse({ url: '/api/storage/file?name=unexpected.png' });
  }, () => api.uploadCanvasProjectPackageImages([
    { id: 'image-1', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
    { id: 'image-2', dataUrl: 'data:image/png;base64,UE5H' },
  ])), /MIME 类型与文件内容不匹配/);
  assert.deepEqual(uploads, []);
});

test('canvas upload compresses oversized images, preserves ratio, and fixes extension', async () => {
  const mocks = withImageCanvas({ width: 12000, height: 6000, outputBytes: 2048 });
  try {
    const source = imageFile('panorama.png', 'image/png', api.CANVAS_IMAGE_MAX_BYTES + 1);
    let request;
    const asset = await withFetch(async (input, options) => {
      request = { input, options };
      return jsonResponse({ id: 'asset-1', kind: 'image', name: 'panorama.jpg', url: '/image.jpg', mime: 'image/jpeg', size: 2048 });
    }, () => api.uploadCanvasAsset(source));

    assert.deepEqual([mocks.canvasSizes[0].width, mocks.canvasSizes[0].height], [6144, 3072]);
    assert.equal(request.input, '/api/canvas/assets');
    assert.equal(request.options.headers['Content-Type'], 'image/jpeg');
    assert.equal(request.options.headers['X-File-Name'], 'panorama.jpg');
    assert.equal(request.options.body.type, 'image/jpeg');
    assert.equal(request.options.body.name, 'panorama.jpg');
    assert.equal(request.options.body.size, 2048);
    assert.equal(asset.optimized, true);
    assert.equal(asset.originalSize, source.size);
    assert.equal(asset.uploadedSize, 2048);
  } finally {
    mocks.restore();
  }
});

test('canvas upload keeps transparent images in an alpha-capable format', async () => {
  const mocks = withImageCanvas({ transparent: true, webpUnsupported: true, outputBytes: 1024 });
  try {
    const source = imageFile('alpha.png', 'image/png', api.CANVAS_IMAGE_MAX_BYTES + 1);
    const result = await api.optimizeCanvasUploadFile(source);
    assert.equal(result.file.type, 'image/png');
    assert.equal(result.file.name, 'alpha.png');
    assert.deepEqual(mocks.encodedTypes.slice(0, 2), ['image/webp', 'image/png']);
  } finally {
    mocks.restore();
  }
});

test('canvas upload blocks oversized images when local encoding fails', async () => {
  const mocks = withImageCanvas({ failEncoding: true });
  try {
    const source = imageFile('broken.png', 'image/png', api.CANVAS_IMAGE_MAX_BYTES + 1);
    let fetchCalled = false;
    await assert.rejects(
      () => withFetch(async () => {
        fetchCalled = true;
        return jsonResponse({});
      }, () => api.uploadCanvasAsset(source)),
      /图片压缩失败/,
    );
    assert.equal(fetchCalled, false);
  } finally {
    mocks.restore();
  }
});

test('canvas video generation keeps provider-specific parameters off non-Cangyuan requests', async () => {
  let request;
  const task = await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ task: { id: 'video-1', status: 'pending' } });
  }, () => api.generateCanvasVideo({ prompt: '镜头推进', model: 'video-model', duration: 8, audio: true, modelParameters: { camera_movement: 'orbit' } }));

  assert.deepEqual(task, { id: 'video-1', status: 'pending' });
  const payload = JSON.parse(request.options.body);
  assert.equal(request.input, '/api/video/generate');
  assert.equal(payload.source, 'canvas');
  assert.equal(payload.model, 'video-model');
  assert.deepEqual(payload.input, { prompt: '镜头推进', seconds: 8, aspectRatio: '16:9', resolution: '720p', referenceImages: [] });
  assert.equal('audio' in payload.input, false);
  assert.equal('modelParameters' in payload.input, false);
});

test('canvas Cangyuan video generation keeps primary settings separate from model parameters', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ task: { id: 'cangyuan-video-1', status: 'pending' } });
  }, () => api.generateCanvasVideo({
    prompt: 'a paper boat',
    model: 'cangyuan-video-model',
    modelRawId: 'sd11-seedance-2.0',
    videoTransport: 'cangyuan-videos',
    operation: 'generate',
    inputMode: 'text',
    duration: 5,
    aspect: '16:9',
    resolution: '720p',
    modelParameters: { face_mode: 'asset', seed: '42' },
  }));

  const payload = JSON.parse(request.options.body);
  assert.equal(request.input, '/api/video/generate');
  assert.equal(payload.model, 'cangyuan-video-model');
  assert.deepEqual(payload.input, {
    prompt: 'a paper boat', operation: 'generate', seconds: 5,
    aspectRatio: '16:9', resolution: '720p', seed: 42,
    referenceImages: [], modelParameters: { face_mode: 'asset' },
  });
  assert.equal('videoTransport' in payload, false);
});

test('canvas Cangyuan video generation rejects malformed model parameters before submission', async () => {
  let fetchCalled = false;
  await assert.rejects(
    () => withFetch(async () => {
      fetchCalled = true;
      return jsonResponse({ task: { id: 'should-not-submit', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: 'a paper boat',
      model: 'cangyuan-video-model',
      videoTransport: 'cangyuan-videos',
      modelParameters: [],
    })),
    /视频模型高级设置格式无效/,
  );
  assert.equal(fetchCalled, false);
});

test('canvas Cangyuan first-frame generation preserves the picture and does not send an unsupported audio switch', async () => {
  const mocks = withImageCanvas();
  try {
    let request;
    let calls = 0;
    await withFetch(async (input, options) => {
      request = { input, options };
      calls += 1;
      return jsonResponse({ task: { id: 'first-frame-video', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: 'animate the connected image',
      idempotencyKey: 'canvas-first-frame',
      model: 'cangyuan-video-model',
      modelRawId: 'gf1-gemini-omni-1.2-flash',
      videoTransport: 'cangyuan-videos',
      inputMode: 'first-frame',
      firstFrame: 'data:image/png;base64,SOURCE',
      duration: 15,
      aspect: '9:16',
      resolution: '1080p',
      audio: true,
    }));
    const payload = JSON.parse(request.options.body);
    assert.equal(calls, 1);
    assert.equal(request.options.headers['Idempotency-Key'], 'canvas-first-frame');
    assert.equal(payload.input.seconds, 15);
    assert.equal(payload.input.aspectRatio, '9:16');
    assert.equal(payload.input.resolution, '1080p');
    assert.equal(payload.input.firstFrame, 'data:image/png;base64,SOURCE');
    assert.deepEqual(payload.input.referenceImages, []);
    assert.equal('generateAudio' in payload.input, false);
    assert.equal('modelParameters' in payload.input, false);
    assert.equal('videoMode' in payload.input, false);
  } finally {
    mocks.restore();
  }
});

test('canvas Cangyuan video generation forwards non-default controls through the shared primary contract', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ task: { id: 'cangyuan-video-custom', status: 'pending' } });
  }, () => api.generateCanvasVideo({
    prompt: 'a paper boat',
    model: 'cangyuan-video-model',
    modelRawId: 'sd20-seedance-2.0-fast',
    videoTransport: 'cangyuan-videos',
    duration: 8,
    aspect: '9:16',
    resolution: '480p',
  }));
  const payload = JSON.parse(request.options.body);
  assert.deepEqual(payload.input, {
    prompt: 'a paper boat', seconds: 8, aspectRatio: '9:16', resolution: '480p', referenceImages: [],
  });
});

test('canvas Muse reference mode sends its connected image as a reference image', async () => {
  const mocks = withImageCanvas();
  try {
    let payload;
    await withFetch(async (_input, options) => {
      payload = JSON.parse(options.body);
      return jsonResponse({ task: { id: 'muse-reference-video', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: 'animate the connected reference',
      model: 'cangyuan-muse',
      modelRawId: 'mu1-muse-video',
      videoTransport: 'cangyuan-videos',
      inputMode: 'reference',
      references: [{ url: 'data:image/png;base64,SOURCE' }],
    }));

    assert.equal(payload.input.referenceImages.length, 1);
    assert.equal(payload.input.referenceImages[0], 'data:image/png;base64,SOURCE');
    assert.equal('firstFrame' in payload.input, false);
  } finally {
    mocks.restore();
  }
});

test('canvas Cangyuan video generation keeps explicit first and last frame slots', async () => {
  const mocks = withImageCanvas();
  try {
    let payload;
    await withFetch(async (_input, options) => {
      payload = JSON.parse(options.body);
      return jsonResponse({ task: { id: 'keyframe-video', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: 'turn to the last frame', modelRawId: 'gf1-gemini-omni-1.2-flash',
      videoTransport: 'cangyuan-videos', inputMode: 'frames',
      firstFrame: 'data:image/png;base64,FIRST', lastFrame: 'data:image/png;base64,LAST',
    }));
    assert.equal(payload.input.firstFrame, 'data:image/png;base64,FIRST');
    assert.equal(payload.input.lastFrame, 'data:image/png;base64,LAST');
    assert.deepEqual(payload.input.referenceImages, []);
  } finally {
    mocks.restore();
  }
});

test('canvas Cangyuan video generation forwards reference images, videos and audio together', async () => {
  const mocks = withImageCanvas();
  try {
    let payload;
    await withFetch(async (_input, options) => {
      payload = JSON.parse(options.body);
      return jsonResponse({ task: { id: 'reference-video', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: 'follow the connected references', modelRawId: 'sd20-seedance-2.0-fast',
      videoTransport: 'cangyuan-videos', inputMode: 'reference',
      references: [{ url: 'data:image/png;base64,PICTURE' }],
      referenceVideos: [{ url: 'https://assets.example.test/motion.mp4' }],
      audios: [{ url: 'data:audio/mpeg;base64,SOUND' }],
    }));
    assert.equal(payload.input.referenceImages.length, 1);
    assert.match(payload.input.referenceImages[0], /^data:image\//u);
    assert.deepEqual(payload.input.referenceVideos, ['https://assets.example.test/motion.mp4']);
    assert.equal(payload.input.referenceVideo, 'https://assets.example.test/motion.mp4');
    assert.deepEqual(payload.input.audios, ['data:audio/mpeg;base64,SOUND']);
    assert.equal(payload.input.audio, 'data:audio/mpeg;base64,SOUND');
  } finally {
    mocks.restore();
  }
});

test('canvas Cangyuan audio generation switch is sent only for documented support', async () => {
  const payloads = [];
  for (const audio of [true, false, undefined]) {
    await withFetch(async (_input, options) => {
      payloads.push(JSON.parse(options.body));
      return jsonResponse({ task: { id: 'audio-video', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: 'a forest with natural sound', modelRawId: 'sd25-seedance-2.0',
      videoTransport: 'cangyuan-videos', audio,
    }));
  }
  assert.deepEqual(payloads.map((payload) => payload.input.generateAudio), [true, false, true]);
  assert.ok(payloads.every((payload) => !('modelParameters' in payload.input)));
});

test('canvas preserves all thirty documented reference images instead of truncating at sixteen', async () => {
  const mocks = withImageCanvas();
  try {
    let payload;
    const references = Array.from({ length: 30 }, (_, index) => ({ url: `data:image/png;base64,PICTURE${index}` }));
    await withFetch(async (_input, options) => {
      payload = JSON.parse(options.body);
      return jsonResponse({ task: { id: 'thirty-image-video', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: 'use all connected pictures', modelRawId: 'sd21-seedance-2.5',
      videoTransport: 'cangyuan-videos', inputMode: 'reference', references,
    }));
    assert.deepEqual(payload.input.referenceImages, references.map((item) => item.url));
  } finally { mocks.restore(); }
});

test('canvas rejects excess reference media before uploading or generating', async () => {
  for (const [field, count, message] of [
    ['references', 31, /最多支持 30 张参考图/u],
    ['referenceVideos', 11, /最多支持 10 个参考视频/u],
    ['audios', 11, /最多支持 10 段参考音频/u],
  ]) {
    let calls = 0;
    await assert.rejects(() => withFetch(async () => {
      calls += 1;
      return jsonResponse({ task: { id: 'must-not-submit', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: 'connected references', modelRawId: 'sd21-seedance-2.5',
      videoTransport: 'cangyuan-videos', inputMode: 'reference',
      [field]: Array.from({ length: count }, () => ({ url: 'data:image/png;base64,PICTURE' })),
    })), message);
    assert.equal(calls, 0);
  }
});

test('canvas Cangyuan video preserves supported aspect and resolution while omitting stale audio', async () => {
  let payload;
  await withFetch(async (_input, options) => {
    payload = JSON.parse(options.body);
    return jsonResponse({ task: { id: 'podcast-video', status: 'pending' } });
  }, () => api.generateCanvasVideo({
    prompt: 'two speakers discussing a story', modelRawId: 'mu1-muse-podcast',
    videoTransport: 'cangyuan-videos', duration: 120, aspect: '9:16', resolution: '1080p', audio: true,
  }));
  assert.deepEqual(payload.input, { prompt: 'two speakers discussing a story', seconds: 120, aspectRatio: '9:16', resolution: '1080p', referenceImages: [] });
});

test('canvas Cangyuan video seed rejects fractional and unsafe values before submission', async () => {
  for (const seed of ['1.5', '9007199254740992', 'random']) {
    let calls = 0;
    await assert.rejects(() => withFetch(async () => {
      calls += 1;
      return jsonResponse({ task: { id: 'invalid-seed', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: 'a paper boat', modelRawId: 'gf1-gemini-omni-1.2-flash',
      videoTransport: 'cangyuan-videos', modelParameters: { seed },
    })), /随机种子必须是安全整数/u);
    assert.equal(calls, 0);
  }
});

test('a failed canvas video node recovers its original task with GET only and keeps one output', async () => {
  const load = createTsRequire(process.cwd());
  const { createMedia, normalizeDocument } = load('./lib/canvas/model');
  const { canRecoverCanvasTaskInBackground } = load('./lib/canvas/task-recovery');
  const { applyCanvasVideoTaskRecovery } = load('./lib/canvas/task-record-recovery');
  const node = createMedia('video', '', '原视频节点', { x: 120, y: 240 });
  node.data.status = 'failed';
  node.data.jobId = 'existing-video-task';
  let document = normalizeDocument({ nodes: [node], edges: [], groups: [] });
  const requests = [];
  assert.equal(canRecoverCanvasTaskInBackground(document.nodes[0]), true);
  const result = await withFetch(async (url, options) => {
    requests.push({ url, method: options?.method ?? 'GET' });
    return jsonResponse({ task: {
      id: 'existing-video-task', status: 'done', videoUrls: ['/recovered-video.mp4', '/extra-video.mp4'],
    } });
  }, () => applyCanvasVideoTaskRecovery({
    nodeId: node.id, taskId: 'existing-video-task', imageParams: { kind: 'image', model: 'auto', aspect: '1:1' },
    readTask: async (id) => (await api.getCanvasVideoTask(id)).task,
    updateDocument: (updater) => { document = updater(document); },
  }));
  assert.deepEqual(result, { kind: 'recovered' });
  assert.deepEqual(requests, [{ url: '/api/video/tasks/existing-video-task?refresh=false', method: 'GET' }]);
  assert.equal(document.nodes.length, 1);
  assert.equal(document.nodes[0].id, node.id);
  assert.equal(document.nodes[0].x, 120);
  assert.equal(document.nodes[0].y, 240);
  assert.equal(document.nodes[0].data.jobId, 'existing-video-task');
  assert.equal(document.nodes[0].data.status, 'completed');
  assert.equal(document.nodes[0].data.url, '/recovered-video.mp4');
  assert.equal(canRecoverCanvasTaskInBackground(document.nodes[0]), false);
});

test('canvas video generation includes saved project style and constraints in its prompt', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ task: { id: 'video-project-brief', status: 'pending' } });
  }, () => api.generateCanvasVideo({
    prompt: '黄昏时的城市街道',
    projectBrief: { style: '写实电影感', audience: '城市旅行者', constraints: '不出现品牌标志' },
  }));

  const payload = JSON.parse(request.options.body);
  assert.equal(request.input, '/api/video/generate');
  assert.equal(payload.input.prompt, [
    '黄昏时的城市街道',
    '',
    '【项目创作简报】',
    '风格：写实电影感',
    '受众：城市旅行者',
    '约束：不出现品牌标志',
    '请将以上信息作为本项目视频创作的一致性参考；若与本次提示词冲突，以本次提示词为准。',
  ].join('\n'));
});

test('canvas video generation retries a lost response with the same idempotency key', async () => {
  const requests = [];
  let attempt = 0;
  const task = await withFetch(async (input, options) => {
    requests.push({ input, key: options.headers['Idempotency-Key'] });
    attempt += 1;
    if (attempt === 1) throw new TypeError('fetch failed');
    return jsonResponse({ task: { id: 'video-recovered', status: 'pending' } });
  }, () => api.generateCanvasVideo({ prompt: '断流后继续生成', model: 'video-model' }));

  assert.deepEqual(task, { id: 'video-recovered', status: 'pending' });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].input, '/api/video/generate');
  assert.equal(requests[0].key, requests[1].key);
});

test('canvas image generation compresses reference images before submitting', async () => {
  const mocks = withImageCanvas({ width: 3200, height: 1800 });
  try {
    let request;
    await withFetch(async (input, options) => {
      request = { input, options };
      return jsonResponse({ images: [{ url: '/generated.png' }] });
    }, () => api.generateCanvasImage({
      prompt: '统一风格',
      imageOperation: 'generate',
      references: [{ url: 'data:image/png;base64,ORIGINAL' }],
    }));

    assert.deepEqual(JSON.parse(request.options.body).references, ['data:image/jpeg;base64,AA==']);
    assert.deepEqual(mocks.encodedTypes, ['image/jpeg']);
  } finally {
    mocks.restore();
  }
});

test('canvas image generation preserves small references without lossy re-encoding', async () => {
  const mocks = withImageCanvas({ width: 1200, height: 800 });
  const reference = 'data:image/png;base64,SMALL';
  try {
    let request;
    await withFetch(async (input, options) => {
      request = { input, options };
      return jsonResponse({ images: [{ url: '/generated.png' }] });
    }, () => api.generateCanvasImage({
      prompt: 'keep the source appearance',
      imageOperation: 'generate',
      references: [{ url: reference }],
    }));

    assert.deepEqual(JSON.parse(request.options.body).references, [reference]);
    assert.deepEqual(mocks.encodedTypes, []);
  } finally {
    mocks.restore();
  }
});

test('stopping a pending canvas image wait aborts the active log read without a recovery request', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    setTimeout: (callback, delay) => globalThis.setTimeout(callback, Math.min(delay, 0)),
    clearTimeout: timer => globalThis.clearTimeout(timer),
  };
  const controller = new AbortController();
  const abortReason = new DOMException('Stopped waiting', 'AbortError');
  const requests = [];

  try {
    await withFetch(async (input, options) => {
      requests.push({ input, signal: options.signal });
      if (input === '/api/generate') return jsonResponse({ pending: true, taskId: 'task-abort' }, 202);
      if (input === '/api/generation-logs?taskId=task-abort') {
        assert.equal(options.signal, controller.signal);
        return new Promise((_, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
        });
      }
      assert.fail(`Unexpected recovery request: ${input}`);
    }, async () => {
      const generation = api.generateCanvasImage({
        taskId: 'task-abort',
        imageOperation: 'generate',
        prompt: 'pending image',
        signal: controller.signal,
      });
      globalThis.setTimeout(() => controller.abort(abortReason), 20);
      await assert.rejects(generation, error => error === abortReason);
    });

    assert.deepEqual(requests.map(request => request.input), [
      '/api/generate',
      '/api/generation-logs?taskId=task-abort',
    ]);
  } finally {
    globalThis.window = originalWindow;
  }
});

test('canvas local editing keeps the original source for compositing and sends a separate move guide', async () => {
  const mocks = withImageCanvas({ width: 3200, height: 1800 });
  try {
    let request;
    await withFetch(async (input, options) => {
      request = { input, options };
      return jsonResponse({ images: [{ url: '/generated.png' }] });
    }, () => api.generateCanvasImage({
      prompt: 'local edit',
      imageOperation: 'edit',
      maskUrl: 'data:image/png;base64,MASK',
      moveGuideUrl: 'data:image/png;base64,MOVE_GUIDE',
      moveSourceMaskUrl: 'data:image/png;base64,MOVE_SOURCE_MASK',
      references: [{ url: 'data:image/png;base64,SOURCE' }],
    }));

    const payload = JSON.parse(request.options.body);
    assert.deepEqual(payload.references, ['data:image/png;base64,SOURCE']);
    assert.equal(payload.mask, 'data:image/png;base64,MASK');
    assert.equal(payload.moveGuide, 'data:image/png;base64,MOVE_GUIDE');
    assert.equal(payload.moveSourceMask, 'data:image/png;base64,MOVE_SOURCE_MASK');
    assert.deepEqual(mocks.encodedTypes, []);
  } finally {
    mocks.restore();
  }
});

test('canvas video generation sends explicit reference mode inputs', async () => {
  const mocks = withImageCanvas();
  try {
    let request;
    await withFetch(async (input, options) => {
      request = { input, options };
      return jsonResponse({ task: { id: 'video-reference', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: '保持人物和服装',
      model: 'video-model',
      inputMode: 'reference',
      references: [{ url: 'data:image/png;base64,one' }, { url: 'data:image/png;base64,two' }],
    }));

    const payload = JSON.parse(request.options.body);
    assert.equal(payload.input.videoMode, 'reference');
    assert.deepEqual(payload.input.referenceImages, ['data:image/png;base64,one', 'data:image/png;base64,two']);
    assert.equal('firstFrame' in payload.input, false);
    assert.equal('lastFrame' in payload.input, false);
  } finally {
    mocks.restore();
  }
});

test('canvas video generation preserves an already-created failed task from a 502 response', async () => {
  const mocks = withImageCanvas();
  try {
    const task = { id: 'video-failed-1', status: 'failed', error: '服务商拒绝请求', errorCode: 'VIDEO_PROVIDER_FAILED' };
    const result = await withFetch(async () => jsonResponse({ ok: false, error: task.error, task }, 502), () => api.generateCanvasVideo({
      prompt: '失败视频',
      projectId: 'creative-project-1',
      canvasId: 'canvas-1',
      nodeId: 'video-node-1',
      model: 'video-model',
    }));

    assert.deepEqual(result, task);
  } finally {
    mocks.restore();
  }
});

test('canvas video generation does not leak reference video into image-only modes', async () => {
  const mocks = withImageCanvas();
  try {
    let request;
    await withFetch(async (input, options) => {
      request = JSON.parse(options.body);
      return jsonResponse({ task: { id: 'video-filtered', status: 'pending' } });
    }, () => api.generateCanvasVideo({
      prompt: '首帧图片',
      model: 'video-model',
      inputMode: 'first-frame',
      references: [{ url: 'data:image/png;base64,first' }],
      referenceVideo: 'data:video/mp4;base64,should-not-be-sent',
    }));

    assert.equal('referenceVideo' in request.input, false);
  } finally {
    mocks.restore();
  }
});

test('canvas video generation sends explicit first-frame and first/last-frame inputs', async () => {
  const mocks = withImageCanvas();
  try {
    const requests = [];
    await withFetch(async (input, options) => {
      requests.push(JSON.parse(options.body));
      return jsonResponse({ task: { id: `video-${requests.length}`, status: 'pending' } });
    }, async () => {
      await api.generateCanvasVideo({
        prompt: '从首帧开始',
        model: 'video-model',
        inputMode: 'first-frame',
        references: [{ url: 'data:image/png;base64,first' }],
      });
      await api.generateCanvasVideo({
        prompt: '从白天过渡到夜晚',
        model: 'video-model',
        inputMode: 'frames',
        references: [{ url: 'data:image/png;base64,first' }, { url: 'data:image/png;base64,last' }],
      });
    });

    assert.equal('videoMode' in requests[0].input, false);
    assert.equal(requests[0].input.firstFrame, 'data:image/png;base64,first');
    assert.equal('lastFrame' in requests[0].input, false);
    assert.deepEqual(requests[0].input.referenceImages, []);
    assert.equal(requests[1].input.videoMode, 'keyframe');
    assert.equal(requests[1].input.firstFrame, 'data:image/png;base64,first');
    assert.equal(requests[1].input.lastFrame, 'data:image/png;base64,last');
    assert.deepEqual(requests[1].input.referenceImages, []);
  } finally {
    mocks.restore();
  }
});

test('canvas video generation maps Agnes V2.0 parameters and omits them for other models', async () => {
  const mocks = withImageCanvas();
  try {
    const requests = [];
    await withFetch(async (input, options) => {
      requests.push(JSON.parse(options.body));
      return jsonResponse({ task: { id: `video-${requests.length}`, status: 'pending' } });
    }, async () => {
      await api.generateCanvasVideo({
        prompt: 'Agnes 自定义尺寸',
        model: 'agnes-v20',
        modelRawId: 'agnes-video-v2.0',
        agnesWidth: 1024,
        agnesHeight: 576,
        agnesNumFrames: 121,
        agnesFrameRate: 24,
      });
      await api.generateCanvasVideo({
        prompt: '普通模型',
        model: 'generic-video',
        modelRawId: 'generic-video',
        agnesWidth: 1024,
        agnesHeight: 576,
        agnesNumFrames: 121,
        agnesFrameRate: 24,
      });
    });

    assert.deepEqual(
      {
        width: requests[0].input.width,
        height: requests[0].input.height,
        numFrames: requests[0].input.numFrames,
        frameRate: requests[0].input.frameRate,
      },
      { width: 1024, height: 576, numFrames: 121, frameRate: 24 },
    );
    assert.equal('seconds' in requests[0].input, false);
    assert.equal('aspectRatio' in requests[0].input, false);
    assert.equal('resolution' in requests[0].input, false);
    assert.equal('agnesWidth' in requests[0].input, false);
    assert.equal('width' in requests[1].input, false);
    assert.equal('height' in requests[1].input, false);
    assert.equal('numFrames' in requests[1].input, false);
    assert.equal('frameRate' in requests[1].input, false);
  } finally {
    mocks.restore();
  }
});

test('canvas video generation blocks incomplete frame inputs before network submission', async () => {
  const mocks = withImageCanvas();
  let fetchCalled = false;
  try {
    await assert.rejects(
      () => withFetch(async () => {
        fetchCalled = true;
        return jsonResponse({ task: { id: 'should-not-submit', status: 'pending' } });
      }, () => api.generateCanvasVideo({
        prompt: '首尾帧不完整',
        inputMode: 'frames',
        references: [{ url: 'data:image/png;base64,first' }],
      })),
      /首尾帧模式请先添加首帧和尾帧图片/,
    );
    assert.equal(fetchCalled, false);
  } finally {
    mocks.restore();
  }
});

test('canvas agent generation marks the request as canvas-originated', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ ok: true, message: '已完成' });
  }, () => api.generateCanvasAgent({
    messages: [{ role: 'user', content: '生成一张海报' }],
    model: 'provider-a-chat-model',
    webMode: 'off',
  }));

  assert.equal(request.input, '/api/agent');
  assert.deepEqual(JSON.parse(request.options.body), {
    source: 'canvas',
    messages: [{ role: 'user', content: '生成一张海报', references: [], files: [] }],
    model: 'provider-a-chat-model',
    webMode: 'off',
    webSearch: false,
    references: [],
    stream: true,
  });
});

test('canvas agent sends only the current turn file attachments', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ ok: true, message: '已完成' });
  }, () => api.generateCanvasAgent({
    messages: [
      { role: 'user', content: '上一轮' },
      { role: 'assistant', content: '收到' },
      { role: 'user', content: '分析这个文件', files: [{ name: 'brief.md', mimeType: 'text/markdown', content: '# Brief', encoding: 'utf8', size: 8 }] },
    ],
  }));

  const payload = JSON.parse(request.options.body);
  assert.deepEqual(payload.messages.map((message) => message.files), [[], [], [{
    name: 'brief.md', mimeType: 'text/markdown', content: '# Brief', encoding: 'utf8', size: 8,
  }]]);
});

test('waiting for a background canvas task responds to local cancellation', async () => {
  const controller = new AbortController();
  const abortReason = new DOMException('Stopped waiting', 'AbortError');
  const abortTimer = setTimeout(() => controller.abort(abortReason), 20);
  try {
    await withFetch(async () => jsonResponse({ log: { status: 'pending' } }), () =>
      assert.rejects(
        () => api.waitForCanvasAgentGeneration('pending-agent-task', 30_000, controller.signal),
        (error) => error === abortReason,
      ),
    );
  } finally {
    clearTimeout(abortTimer);
  }
});

test('canvas agent preserves image references on earlier user turns', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ ok: true, message: '?????' });
  }, () => api.generateCanvasAgent({
    messages: [
      { role: 'user', content: '????', references: [{ id: 'paste-1', kind: 'image', name: '????', url: 'data:image/png;base64,PREPARED' }] },
      { role: 'assistant', content: '??' },
      { role: 'user', content: '????' },
    ],
    model: 'provider-a-chat-model',
  }));

  const payload = JSON.parse(request.options.body);
  assert.deepEqual(payload.messages[0].references, [{
    id: 'paste-1', kind: 'image', name: '????', url: 'data:image/png;base64,PREPARED',
  }]);
  assert.deepEqual(payload.messages[1].references, []);
});

test('canvas agent consumes status, delta, and final SSE events', async () => {
  const events = [
    'data: {"type":"status","stage":"answering","message":"正在生成回复…"}\n\n',
    'data: {"type":"delta","text":"第一段"}\n\n',
    'data: {"type":"delta","text":"第二段"}\n\n',
    'data: {"type":"final","message":"第一段第二段","model":"Agnes 2.5 Flash"}\n\n',
  ];
  const received = [];
  const encoded = events.map((value) => new TextEncoder().encode(value));
  const result = await withFetch(async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'text/event-stream' }),
    body: {
      getReader() {
        let index = 0;
        return { read: async () => index < encoded.length ? { done: false, value: encoded[index++] } : { done: true, value: undefined } };
      },
    },
  }), () => api.generateCanvasAgent({
    messages: [{ role: 'user', content: '描述这张图' }],
    model: 'provider-a-chat-model',
  }, (event) => received.push(event)));

  assert.equal(result.message, '第一段第二段');
  assert.equal(result.model, 'Agnes 2.5 Flash');
  assert.deepEqual(received.map((event) => event.type), ['status', 'delta', 'delta', 'final']);
});

test('canvas agent forwards the same explicit deliverable contract as the main Agent', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ ok: true, message: '这是一幅水墨画。', deliverable: 'TEXT', images: [] });
  }, () => api.generateCanvasAgent({
    messages: [{ role: 'user', content: '描述下这个画面' }],
    model: 'provider-a-chat-model',
    deliverable: 'TEXT',
    intentReason: '检测到文字描述任务',
  }));

  const payload = JSON.parse(request.options.body);
  assert.equal(payload.stream, true);
  assert.equal(payload.deliverable, 'TEXT');
  assert.equal(payload.intentReason, '检测到文字描述任务');
});

test('canvas agent forwards explicit reverse-prompt tasks', async () => {
  const mocks = withImageCanvas();
  try {
    let request;
    await withFetch(async (input, options) => {
      request = { input, options };
      return jsonResponse({ ok: true, message: '已完成' });
    }, () => api.generateCanvasAgent({
      messages: [{ role: 'user', content: '反推图片提示词' }],
      model: 'provider-a-chat-model',
      task: 'reverse_prompt',
      references: [{ url: 'data:image/jpeg;base64,AA==', name: '参考图' }],
    }));

    assert.equal(JSON.parse(request.options.body).task, 'reverse_prompt');
  } finally {
    mocks.restore();
  }
});

test('canvas agent forwards smart variant planning as a text-only task', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ ok: true, message: '{"variants":[]}' });
  }, () => api.generateCanvasAgent({
    messages: [{ role: 'user', content: '按 sourceId 整理变体' }],
    model: 'provider-a-chat-model',
    task: 'smart_variant_planning',
    deliverable: 'TEXT',
  }));

  const payload = JSON.parse(request.options.body);
  assert.equal(payload.task, 'smart_variant_planning');
  assert.equal(payload.deliverable, 'TEXT');
  assert.equal(payload.webMode, 'off');
});

test('canvas agent forwards one-take task duration in the request payload', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ ok: true, message: '已完成' });
  }, () => api.generateCanvasAgent({
    messages: [{ role: 'user', content: '请按顺序输出视频 Prompt' }],
    model: 'provider-a-chat-model',
    task: 'one_take_video_prompt',
    durationSeconds: 27,
  }));

  const payload = JSON.parse(request.options.body);
  assert.equal(request.input, '/api/agent');
  assert.equal(payload.task, 'one_take_video_prompt');
  assert.equal(payload.durationSeconds, 27);
});

test('canvas agent task inference only applies image-backed prompt work', () => {
  assert.equal(api.inferCanvasAgentTask('反推图片提示词', true), 'reverse_prompt');
  assert.equal(api.inferCanvasAgentTask('反推图片提示词', false), undefined);
  assert.equal(api.inferCanvasAgentTask('请优化这段提示词', true), 'optimize_prompt');
});

test('canvas agent references use the compact image format before sending', async () => {
  const mocks = withImageCanvas({ width: 3200, height: 1800 });
  try {
    let request;
    await withFetch(async (input, options) => {
      request = { input, options };
      return jsonResponse({ ok: true, message: '已完成' });
    }, () => api.generateCanvasAgent({
      messages: [{ role: 'user', content: '请反推提示词' }],
      model: 'provider-a-chat-model',
      references: [
        { url: 'data:image/png;base64,ORIGINAL-1', name: '第一张' },
        { url: 'data:image/png;base64,ORIGINAL-2', name: '第二张' },
      ],
    }));

    const payload = JSON.parse(request.options.body);
    assert.equal(request.input, '/api/agent');
    assert.deepEqual(payload.messages[0].references, [
      { id: 'canvas-ref-1', kind: 'image', name: '第一张', url: 'data:image/jpeg;base64,AA==' },
      { id: 'canvas-ref-2', kind: 'image', name: '第二张', url: 'data:image/jpeg;base64,AA==' },
    ]);
    assert.deepEqual(mocks.encodedTypes, ['image/jpeg', 'image/jpeg']);
  } finally {
    mocks.restore();
  }
});

test('canvas agent reuses a bounded prepared-reference cache and invalidates by URL', async () => {
  const mocks = withImageCanvas({ width: 2600, height: 1800 });
  try {
    const firstUrl = 'data:image/png;base64,CACHE-UNIQUE-A';
    const secondUrl = 'data:image/png;base64,CACHE-UNIQUE-B';
    await Promise.all([
      api.prepareCanvasAgentReferences([{ url: firstUrl }]),
      api.prepareCanvasAgentReferences([{ url: firstUrl }]),
    ]);
    assert.equal(mocks.encodedTypes.length, 1);
    await api.prepareCanvasAgentReferences([{ url: secondUrl }]);
    assert.equal(mocks.encodedTypes.length, 2);
    assert.equal(api.CANVAS_AGENT_REFERENCE_CACHE_LIMIT, 16);
  } finally {
    mocks.restore();
  }
});

test('canvas agent normalizes absolute loopback storage references before reading them', async () => {
  const requested = [];
  await withFileReader(() => withFetch(async (input) => {
    requested.push(input);
    return binaryResponse('image/png');
  }, () => api.asDataUrl('http://localhost:3210/api/storage/file?name=canvas-image.png')));

  assert.deepEqual(requested, ['/api/storage/file?name=canvas-image.png']);
});

test('canvas agent recovers a missing local file from the browser image cache', async () => {
  const mocks = withImageCanvas({ width: 1600, height: 900 });
  const requested = [];
  try {
    const dataUrl = await withFetch(async (input) => {
      requested.push(input);
      return { ok: false, status: 404, async blob() { return new Blob(); } };
    }, () => api.asDataUrl('/api/storage/file?name=canvas-image.png'));

    assert.deepEqual(requested, ['/api/storage/file?name=canvas-image.png']);
    assert.equal(dataUrl, 'data:image/png;base64,AA==');
  } finally {
    mocks.restore();
  }
});

test('canvas agent reports a missing local file when the browser cache is also empty', async () => {
  const mocks = withImageCanvas({ width: 1600, height: 900 });
  const originalImage = globalThis.Image;
  class MissingImage {
    naturalWidth = 0;
    naturalHeight = 0;
    width = 0;
    height = 0;
    onload;
    onerror;
    set src(_value) { queueMicrotask(() => this.onerror?.()); }
  }
  globalThis.Image = MissingImage;
  try {
    await assert.rejects(
      () => withFetch(async () => ({ ok: false, status: 404 }), () => api.asDataUrl('/api/storage/file?name=gone.png')),
      /本地图片文件已丢失，请重新导入/,
    );
  } finally {
    globalThis.Image = originalImage;
    mocks.restore();
  }
});

test('canvas agent archives a remote reference on the server when the browser cannot read it', async () => {
  const mocks = withImageCanvas({ width: 1600, height: 900 });
  const requested = [];
  let payload;
  try {
    const remote = 'https://task-cdn.example.com/?url=stale-model-sheet.png';
    const archived = '/api/storage/file?name=archived-model-sheet.png';
    await withFileReader(() => withFetch(async (input, options) => {
      requested.push(input);
      if (input === remote) throw new TypeError('Failed to fetch');
      if (input === '/api/storage/images') return jsonResponse({ ok: true, images: [{ url: archived }] });
      if (input === archived) return binaryResponse('image/png');
      payload = JSON.parse(options?.body || '{}');
      return jsonResponse({ ok: true, message: '已完成' });
    }, () => api.generateCanvasAgent({
      messages: [{ role: 'user', content: '照这张图继续' }],
      model: 'provider-a-chat-model',
      references: [{ url: remote, name: '继续生成图片 1' }],
    })));

    assert.deepEqual(requested.slice(0, 3), [remote, '/api/storage/images', archived]);
    assert.equal(payload.messages[0].references[0].url, 'data:image/jpeg;base64,AA==');
  } finally {
    mocks.restore();
  }
});

test('canvas agent names the reference it cannot read instead of blaming the network', async () => {
  let archiveAttempted = false;
  const remote = 'https://task-cdn.example.com/?url=gone-model-sheet.png';
  await withFetch(async (input) => {
    if (input === remote) throw new TypeError('Failed to fetch');
    if (input === '/api/storage/images') {
      archiveAttempted = true;
      return jsonResponse({ error: '图片保存失败' }, 400);
    }
    return jsonResponse({ ok: true, message: '已完成' });
  }, async () => {
    await assert.rejects(
      () => api.generateCanvasAgent({
        messages: [{ role: 'user', content: '照这张图继续' }],
        model: 'provider-a-chat-model',
        references: [{ url: remote, name: '继续生成图片 1' }],
      }),
      (error) => {
        assert.match(error.message, /参考素材「继续生成图片 1」读取失败/);
        assert.match(error.message, /已失效/);
        assert.doesNotMatch(error.message, /Failed to fetch/);
        return true;
      },
    );
  });
  assert.equal(archiveAttempted, true);
});

test('canvas media archiving keeps only the addresses the server could store', async () => {
  const requests = [];
  const archived = await withFetch(async (input, options) => {
    requests.push({ input, body: JSON.parse(options?.body || '{}') });
    if (String(input) !== '/api/storage/images') return jsonResponse({ error: 'unexpected' }, 404);
    return options.body.includes('gone.png')
      ? jsonResponse({ error: '图片保存失败' }, 400)
      : jsonResponse({ ok: true, images: [{ url: '/api/storage/file?name=kept.png' }] });
  }, () => api.archiveCanvasImages([
    'https://task-cdn.example.com/?url=fresh.png',
    'https://task-cdn.example.com/?url=gone.png',
    'data:image/png;base64,AA==',
    '/api/storage/file?name=already-local.png',
  ]));

  assert.deepEqual(requests.map((request) => request.body.images[0].url), [
    'https://task-cdn.example.com/?url=fresh.png',
    'https://task-cdn.example.com/?url=gone.png',
    'data:image/png;base64,AA==',
  ]);
  assert.deepEqual([...archived.entries()], [
    ['https://task-cdn.example.com/?url=fresh.png', '/api/storage/file?name=kept.png'],
    ['data:image/png;base64,AA==', '/api/storage/file?name=kept.png'],
  ]);
});

test('canvas inline archiving reports data URLs that remain after partial archive failure', async () => {
  const nodes = [{ id: 'image', type: 'media', x: 0, y: 0, data: {
    kind: 'image',
    url: 'data:image/png;base64,AA==',
    mask: { dataUrl: 'data:image/png;base64,MASK==' },
  } }];
  const result = await withFetch(async (_input, options) => {
    const url = JSON.parse(options?.body || '{}').images?.[0]?.url;
    return url?.includes('MASK')
      ? jsonResponse({ error: '图片保存失败' }, 400)
      : jsonResponse({ ok: true, images: [{ url: '/api/storage/file?name=image.png' }] });
  }, () => api.archiveCanvasInlineImages(nodes));

  assert.deepEqual([...result.archived.entries()], [
    ['data:image/png;base64,AA==', '/api/storage/file?name=image.png'],
  ]);
  assert.deepEqual(result.remaining, ['data:image/png;base64,MASK==']);
});

test('canvas save preparation archives remote, layered, and embedded image references', async () => {
  const requested = [];
  const nodes = [
    { data: {
      kind: 'image',
      url: 'https://task-cdn.example.com/fresh.png',
      layerSet: { layers: [{ url: 'https://task-cdn.example.com/layer.png' }] },
      mask: { sourceImageDataUrl: 'data:image/png;base64,AA==' },
    } },
    { data: { kind: 'image', url: '/api/storage/file?name=already-local.png' } },
    { data: { kind: 'video', url: 'https://task-cdn.example.com/clip.mp4' } },
  ];
  const result = await withFetch(async (input, options) => {
    assert.equal(String(input), '/api/storage/images');
    const url = JSON.parse(options?.body || '{}').images?.[0]?.url;
    requested.push(url);
    return jsonResponse({ ok: true, images: [{ url: `/api/storage/file?name=archived-${requested.length}.png` }] });
  }, () => api.archiveCanvasNodeMedia(nodes));

  assert.deepEqual(requested, [
    'https://task-cdn.example.com/fresh.png',
    'https://task-cdn.example.com/layer.png',
    'data:image/png;base64,AA==',
  ]);
  assert.equal(result.archived.size, 3);
  assert.deepEqual([...result.archived.values()], [
    '/api/storage/file?name=archived-1.png',
    '/api/storage/file?name=archived-2.png',
    '/api/storage/file?name=archived-3.png',
  ]);
  assert.deepEqual(result.remaining, []);
});

test('canvas save preparation leaves unarchived links detectable after a storage failure', async () => {
  const remote = 'https://task-cdn.example.com/gone.png';
  const result = await withFetch(async () => jsonResponse({ error: '图片保存失败' }, 400),
    () => api.archiveCanvasNodeMedia([{ data: { kind: 'image', url: remote } }]));

  assert.equal(result.archived.size, 0);
  assert.deepEqual(result.remaining, [remote]);
});
test('canvas media archiving includes inline images and temporary remote image addresses', () => {
  const nodes = [
    { data: { kind: 'image', url: 'https://task-cdn.example.com/?url=fresh.png' } },
    { data: { kind: 'image', url: 'https://task-cdn.example.com/?url=fresh.png' } },
    { data: { kind: 'image', url: '/api/storage/file?name=local.png' } },
    { data: { kind: 'image', url: 'http://localhost:3210/api/storage/file?name=local.png' } },
    { data: { kind: 'video', url: 'https://task-cdn.example.com/?url=clip.mp4' } },
    { data: { kind: 'audio', url: 'https://task-cdn.example.com/?url=voice.mp3' } },
    { data: { kind: 'image', url: 'data:image/png;base64,AA==', mask: { sourceImageDataUrl: 'data:image/png;base64,MASK==' } } },
  ];
  assert.deepEqual(api.canvasMediaUrlsToArchive(nodes), [
    'https://task-cdn.example.com/?url=fresh.png',
    'data:image/png;base64,AA==',
    'data:image/png;base64,MASK==',
  ]);
  assert.deepEqual(api.canvasInlineImageUrls(nodes), ['data:image/png;base64,AA==', 'data:image/png;base64,MASK==']);
  const original = nodes[6].data;
  const replaced = api.replaceCanvasMediaUrls(original, new Map([
    ['data:image/png;base64,AA==', '/api/storage/file?name=image.png'],
    ['data:image/png;base64,MASK==', '/api/storage/file?name=mask.png'],
  ]));
  assert.equal(replaced.url, '/api/storage/file?name=image.png');
  assert.equal(replaced.mask.sourceImageDataUrl, '/api/storage/file?name=mask.png');
  assert.equal(original.url, 'data:image/png;base64,AA==');
});

test('canvas upscale marks the request as canvas-originated', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [] });
  }, () => api.generateCanvasUpscale({ referenceUrl: 'data:image/png;base64,AA==', scale: 2 }));

  assert.equal(request.input, '/api/upscale');
  assert.equal(JSON.parse(request.options.body).source, 'canvas');
});

test('canvas upscale marks original-image read failures as definitely not submitted', async () => {
  const requests = [];
  const failure = await withFetch(async (input) => {
    requests.push(String(input));
    throw new Error('source image unavailable');
  }, async () => {
    try {
      await api.generateCanvasUpscale({ referenceUrl: 'https://images.invalid/source.png', scale: 2 });
      assert.fail('image read should fail before the upscale request');
    } catch (error) {
      return error;
    }
  });

  assert.deepEqual(requests, ['https://images.invalid/source.png']);
  assert.equal(failure.upscaleRequestNotSubmitted, true);
  assert.equal(api.canvasUpscaleCanResubmitAfterError(failure), true);
});

test('canvas upscale never treats a bare 4xx or interrupted wait as confirmed rejection', async () => {
  for (const [status, body, retryable] of [
    [499, { error: 'local wait stopped' }, false],
    [409, { error: 'conflict' }, false],
    [502, { error: 'lost response', providerPossiblyAccepted: true }, false],
    [400, { error: 'bad input', upscaleRequestNotSubmitted: true }, true],
    [502, { error: 'upstream task failed', upscaleTaskTerminal: true }, true],
  ]) {
    const requests = [];
    await withFetch(async (input, options) => {
      requests.push([input, options.method]);
      return new Response(JSON.stringify(body), { status });
    }, () => assert.rejects(
      api.generateCanvasUpscale({ referenceUrl: 'data:image/png;base64,AA==', scale: 2 }),
      (error) => api.canvasUpscaleCanResubmitAfterError(error) === retryable,
    ));
    assert.deepEqual(requests, [['/api/upscale', 'POST']]);
  }
});

test('canvas Tencent upscale sends only the Tencent-supported parameters', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [{ url: '/tencent.png' }], status: 'succeeded' });
  }, () => api.generateCanvasUpscale({
    taskId: 'canvas-run-1',
    sourceImageId: 'source-image-1',
    model: 'tencent-super-resolution',
    referenceUrl: 'data:image/png;base64,AA==',
    scale: 4,
    cloud: true,
    seed: 123,
    colorCorrection: 'none',
    resizeMethod: 'nearest',
  }));

  const payload = JSON.parse(request.options.body);
  assert.deepEqual(payload, {
    source: 'canvas',
    taskId: 'canvas-run-1',
    prompt: 'Upscale this image',
    model: 'tencent-super-resolution',
    reference: 'data:image/png;base64,AA==',
    referenceImages: [{ name: '超分原图', url: 'data:image/png;base64,AA==' }],
    sourceImageId: 'source-image-1',
    scale: 4,
  });
});

test('canvas Alibaba upscale sends its output format and JPG quality', async () => {
  let request;
  await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ images: [{ url: '/aliyun.jpg' }], status: 'succeeded' });
  }, () => api.generateCanvasUpscale({
    model: 'aliyun-standard-super-resolution',
    referenceUrl: 'data:image/png;base64,AA==',
    scale: 3,
    cloud: true,
    outputFormat: 'jpg',
    outputQuality: 72,
    size: '2048x2048',
    seed: 123,
    colorCorrection: 'none',
    resizeMethod: 'nearest',
  }));

  const payload = JSON.parse(request.options.body);
  assert.equal(payload.model, 'aliyun-standard-super-resolution');
  assert.equal(payload.scale, 3);
  assert.equal(payload.outputFormat, 'jpg');
  assert.equal(payload.outputQuality, 72);
  assert.equal('size' in payload, false);
  assert.equal('seed' in payload, false);
  assert.equal('colorCorrection' in payload, false);
  assert.equal('resizeMethod' in payload, false);
});

test('canvas video polling uses the SANMAO task endpoint', async () => {
  let request;
  const result = await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ task: { id: 'task/1', status: 'done', providerProgress: 37, providerStatus: 'RUNNING', providerTaskId: 'upstream-1', videoUrls: ['/video.mp4'] } });
  }, () => api.getCanvasVideoTask('task/1'));

  assert.equal(request.input, '/api/video/tasks/task%2F1?refresh=false');
  assert.deepEqual(request.options, { cache: 'no-store' });
  assert.equal(result.task.providerProgress, 37);
  assert.equal(result.task.providerStatus, 'RUNNING');
  assert.equal(result.task.providerTaskId, 'upstream-1');
  assert.deepEqual(result.task.videoUrls, ['/video.mp4']);
});

test('distinguishes a missing video task from transient canvas API errors', async () => {
  await withFetch(async () => jsonResponse({ error: '视频任务不存在' }, 404), async () => {
    await assert.rejects(api.getCanvasVideoTask('missing'), (error) => {
      assert.ok(error instanceof api.CanvasApiError);
      assert.equal(error.status, 404);
      assert.equal(api.isMissingCanvasVideoTaskError(error), true);
      return true;
    });
  });

  await withFetch(async () => jsonResponse({ error: '任务存储暂不可用' }, 500), async () => {
    await assert.rejects(api.getCanvasVideoTask('task-1'), (error) => {
      assert.ok(error instanceof api.CanvasApiError);
      assert.equal(error.status, 500);
      assert.equal(api.isMissingCanvasVideoTaskError(error), false);
      return true;
    });
  });
});

test('canvas image intent preview forwards the prompt, reference count, and cancellation signal', async () => {
  const controller = new AbortController();
  let request;
  const result = await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ operation: 'reference-generate', classifierStatus: 'used' });
  }, () => api.previewCanvasImageIntent({
    prompt: 'Use the linked image as a visual reference',
    imageReferenceCount: 2,
    hasMask: false,
  }, controller.signal));

  assert.equal(request.input, '/api/generate/intent');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.signal, controller.signal);
  assert.deepEqual(JSON.parse(request.options.body), {
    prompt: 'Use the linked image as a visual reference',
    imageReferenceCount: 2,
    hasMask: false,
  });
  assert.equal(result.operation, 'reference-generate');
});

test('canvas video cancellation uses the existing Worker-owned task control route', async () => {
  let request;
  const result = await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ task: { id: 'video-task-1', status: 'cancelled' } });
  }, () => api.stopCanvasVideoTaskTracking('video-task-1'));

  assert.equal(request.input, '/api/video/tasks/video-task-1');
  assert.equal(request.options.method, 'PATCH');
  assert.deepEqual(JSON.parse(request.options.body), { action: 'cancel' });
  assert.equal(result.task.status, 'cancelled');
});

test('canvas video retry uses the existing Worker-owned task control route', async () => {
  let request;
  const result = await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ task: { id: 'video-task-2', status: 'pending', retryOf: 'video-task-1' } });
  }, () => api.retryCanvasVideoTask('video-task-1'));

  assert.equal(request.input, '/api/video/tasks/video-task-1');
  assert.equal(request.options.method, 'PATCH');
  assert.deepEqual(JSON.parse(request.options.body), { action: 'retry' });
  assert.equal(result.task.retryOf, 'video-task-1');
});

test('canvas batch video retry uses the explicit failure-only Worker action', async () => {
  let request;
  const result = await withFetch(async (input, options) => {
    request = { input, options };
    return jsonResponse({ task: { id: 'video-task-2', status: 'pending', retryOf: 'video-task-1' } });
  }, () => api.retryFailedCanvasVideoTask('video-task-1'));

  assert.equal(request.input, '/api/video/tasks/video-task-1');
  assert.equal(request.options.method, 'PATCH');
  assert.deepEqual(JSON.parse(request.options.body), { action: 'retry-failed' });
  assert.equal(result.task.retryOf, 'video-task-1');
});
