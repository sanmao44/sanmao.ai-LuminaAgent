import { strToU8, zipSync } from 'fflate';
import type { MotionBoard, MotionExport, MotionPart } from '@/packages/contracts/figma-psd';
import { buildCroppedPsdBytes } from '@/lib/image-layer-export';
import { drawBoard } from './raster';

export function exportBoard(board: MotionBoard): MotionExport {
  const canvas = document.createElement('canvas');
  try {
    const { name, width, height, layers, folders } = board;
    const pixels = drawBoard(canvas, board, new Set()).getImageData(0, 0, width, height).data;
    const psd = buildCroppedPsdBytes(width, height, layers, pixels, folders);
    return { name, width, height, psd, folders,
      parts: layers.map(({ name, bounds, text }) => ({ name, bounds, text })) };
  } finally { canvas.width = 0; }
}

// Only numeric properties and JSON-escaped data literals go into the ES3 program. No eval, system
// commands, networking or file writes. Use the ordinal instead of matching truncated PSD names.
function typeCopy({ text, bounds, name }: MotionPart, i: number) {
  if (!text || text.value.length > 16000) return [];
  return [{ i, name, box: [bounds.left, bounds.top, bounds.width, bounds.height],
    value: text.value.replace(/\r?\n/g, '\r'), font: text.font || '', size: text.size || bounds.height,
    rgb: text.color || null, leading: text.leading || 0, tracking: text.tracking || 0, alignment: text.alignment || 'LEFT', keepRaster: !!text.preserveAppearance }];
}

export function aeScript(boards: MotionExport[]) {
  const data = boards.map(({ name, parts }) => ({ file: `${name}.psd`, n: parts.length, types: parts.flatMap(typeCopy) }));
  const literal = JSON.stringify(data).replace(/[\u007f-\uffff<>]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return `#target aftereffects
(function () {
    var jobs = ${literal};
    var dir = File($.fileName).parent, issues = [], imported = 0;
    var project = app.project || app.newProject();
    function addType(comp, original, t) {
        var copy, visible = original.enabled, safe = !t.keepRaster && !!t.font && !!t.rgb;
        try {
            copy = comp.layers.addText(t.value);
            copy.enabled = false;
            copy.name = '[T] ' + t.name;
            copy.label = 9;
            copy.moveBefore(original);
            var prop = copy.property('ADBE Text Properties').property('ADBE Text Document');
            var doc = prop.value;
            doc.fontSize = Math.min(1296, Math.max(1, t.size));
            if (t.font) {
                try {
                    var candidates = app.fonts && app.fonts.getFontsByPostScriptName(t.font);
                    if (candidates && candidates.length && !candidates[0].isSubstitute) {
                        doc.font = t.font;
                    } else {
                        safe = false;
                        if (!app.fonts) doc.font = t.font;
                    }
                } catch (fontError) { safe = false; }
            }
            if (t.rgb) { doc.applyFill = true; doc.fillColor = t.rgb; }
            if (t.leading > 0) { doc.autoLeading = false; doc.leading = t.leading; }
            doc.applyStroke = false;
            doc.tracking = Math.max(-5000, Math.min(10000, t.tracking));
            if (t.alignment === 'CENTER') doc.justification = ParagraphJustification.CENTER_JUSTIFY;
            else if (t.alignment === 'RIGHT') doc.justification = ParagraphJustification.RIGHT_JUSTIFY;
            else doc.justification = ParagraphJustification.LEFT_JUSTIFY;
            prop.setValue(doc);
            var r = copy.sourceRectAtTime(0, false), b = t.box;
            if (!r.width || !r.height) throw Error('Text bounds could not be measured');
            var tr = copy.property('ADBE Transform Group');
            tr.property('ADBE Anchor Point').setValue([r.left + r.width/2, r.top + r.height/2]);
            var center = original.property('ADBE Transform Group').property('ADBE Position').value;
            tr.property('ADBE Position').setValue([center[0], center[1]]);
            var sx = b[2]/r.width, sy = b[3]/r.height;
            if (Math.abs(sx/sy - 1) > 0.08 || Math.abs(sy - 1) > 0.15 || prop.value.font !== t.font) safe = false;
            tr.property('ADBE Scale').setValue([100*sx, 100*sy]);
            copy.outPoint = comp.duration;
            copy.selected = false;
            if (safe && visible) {
                copy.enabled = true;
                original.enabled = false;
            } else {
                copy.name = '[T backup] ' + t.name;
            }
        } catch (error) {
            try { original.enabled = visible; } catch (restoreError) {}
            if (copy) { try { copy.enabled = false; copy.remove(); } catch (removeError) {} }
            throw error;
        }
    }
    function collectLayers(comp, originals) {
        comp.frameRate = 25; comp.duration = 10;
        comp.workAreaStart = 0; comp.workAreaDuration = 10;
        for (var j = comp.numLayers; j >= 1; j--) {
            var layer = comp.layer(j);
            if (layer.source instanceof CompItem) collectLayers(layer.source, originals);
            else originals.push({ comp: comp, layer: layer });
            if (!layer.locked) layer.outPoint = 10;
        }
    }
    app.beginUndoGroup('Figma to AE');
    try {
        for (var k = 0; k < jobs.length; k++) {
            var job = jobs[k];
            try {
                var file = new File(dir.fullName + '/' + job.file);
                if (!file.exists) throw Error('Missing PSD');
                var opts = new ImportOptions(file);
                if (!opts.canImportAs(ImportAsType.COMP_CROPPED_LAYERS)) throw Error('No layered composition');
                opts.importAs = ImportAsType.COMP_CROPPED_LAYERS;
                opts.sequence = false;
                var comp = project.importFile(opts);
                if (!(comp instanceof CompItem)) throw Error('Not a composition');
                imported++;
                var originals = [], j;
                collectLayers(comp, originals);
                if (originals.length === job.n) {
                    for (j = 0; j < job.types.length; j++) {
                        var t = job.types[j];
                        try { addType(originals[t.i].comp, originals[t.i].layer, t); }
                        catch (textError) { issues.push(t.name + ' : ' + textError.toString()); }
                    }
                } else if (job.types.length) issues.push(job.file + ' : layer count changed, text copies skipped');
                comp.time = 0; comp.openInViewer();
            } catch (err) { issues.push(job.file + ' : ' + err.toString()); }
        }
    } finally { app.endUndoGroup(); }
    if (issues.length) alert('Imported: ' + imported + '/' + jobs.length + '\\n' + issues.join('\\n'));
}());`;
}

export function makeBundle(files: MotionExport[], ae: boolean) {
  if (!files.length) throw new Error('没有待导出的画板。');
  const entries: Record<string, Uint8Array> = {};
  for (const file of files) entries[file.name + '.psd'] = file.psd;
  if (ae) {
    entries['Import-to-AE.jsx'] = strToU8(aeScript(files));
    entries['README.txt'] = strToU8('\uFEFFFigma → AE 动画分层 · © 2026 sanmao鸽\r\n请先完整解压。PSD 是 AE 的关联素材，请把整个文件夹放到固定位置后再导入，不要删除、移动或改名 PSD。\r\nAE：文件 → 脚本 → 运行脚本文件，选择 Import-to-AE.jsx。每个画板生成 25 fps、10 秒的独立合成。\r\n每板最多 5 个 PSD 文件夹。AE 可能将组导入为预合成，双击可编辑组内图层。\r\n原文字像素作为 AE 外观备份。[T] 为可编辑的 AE 文字层，字体和排版尺寸匹配时自动关闭原像素层。复杂样式、字体缺失或尺寸偏差时保留原像素，双击 [T backup] 修改文字后可手动切换两层的可见性。组内合并的文字或已转曲且无字稿的路径无法单独编辑。单独导出的 PSD 仍是像素层。\r\n也可直接导入 PSD，选「合成 - 保持图层大小」。预览里的隐藏开关不影响输出。这是动画素材，不包含预设关键帧；在 AE 中按 P / S / R 为位置、缩放或旋转添加关键帧。\r\n');
  }
  const single = files.length === 1 && !ae;
  const bytes = single ? files[0].psd : zipSync(entries, { level: 1 });
  return { bytes, single, filename: single ? files[0].name + '.psd' : ae ? 'Figma-AE.zip' : 'Figma-PSD.zip' };
}

export function downloadBundle(boards: MotionBoard[], ae: boolean) {
  const { bytes, single, filename } = makeBundle(boards.map(exportBoard), ae);
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: single ? 'image/vnd.adobe.photoshop' : 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return filename;
}
