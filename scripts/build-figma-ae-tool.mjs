import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
async function outputDirectory(target) {
  if (!target) return mkdtemp(path.join(os.tmpdir(), 'sanmao-figma-ae-'));
  const out = path.resolve(target);
  const relative = path.relative(root, out);
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
    throw new Error('Output must be outside the source project.');
  }
  try {
    await mkdir(out, { recursive: false });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Output already exists; choose a new folder.');
    throw error;
  }
  return out;
}
const out = await outputDirectory(process.argv[2]);
await cp(path.join(root, 'public', 'figma-ae-plugin'), path.join(out, 'figma-ae-plugin'), { recursive: true });
const result=await build({entryPoints:[path.join(root,'components/figma-psd/portable-entry.tsx')],bundle:true,write:false,outfile:path.join(out,'tool.js'),format:'iife',target:'es2020',platform:'browser',jsx:'automatic',loader:{'.module.css':'local-css'},minify:true,legalComments:'inline',logLevel:'warning'});
const js=result.outputFiles.find(file=>file.path.endsWith('.js'));
const css=result.outputFiles.find(file=>file.path.endsWith('.css'));
if(!js||!css||js.contents.byteLength>25*1024*1024)throw Error('Portable application bundle validation failed.');
const licenses=[];
for(const name of ['fflate','react','react-dom','scheduler']) licenses.push('\n\n--- '+name+' ---\n\n'+await readFile(path.join(root,'node_modules',name,'LICENSE'),'utf8'));
const slash=String.fromCharCode(92);
const escape=(text,tag)=>text.split('</'+tag).join('<'+slash+'/'+tag);
const boot=':root{color-scheme:light;--modern-bg:#f4f5f8;--modern-panel:#fff;--modern-panel-2:#f7f8fb;--modern-line:#e0e3eb;--modern-line-strong:#c5cad6;--modern-ink:#171a23;--modern-secondary:#535c6d;--modern-muted:#626b7a;--modern-accent:#5747d8;--modern-accent-ink:#4739ba;--modern-focus:#6658e8}html[data-theme=dark]{color-scheme:dark;--modern-bg:#0d0f14;--modern-panel:#151820;--modern-panel-2:#1c202a;--modern-line:#2a303d;--modern-line-strong:#485163;--modern-ink:#f3f5fa;--modern-secondary:#b4bdcc;--modern-muted:#a3adbd;--modern-accent:#9a8cff;--modern-accent-ink:#c0b7ff;--modern-focus:#9a8cff}body{margin:0;font:14px system-ui,Microsoft YaHei,sans-serif}';
const html=['<!doctype html>','<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Figma → AE 动画分层 · 独立版</title><style>'+boot+escape(css.text,'style')+'</style></head><body><div id="root"></div>','<script>try{if(localStorage.getItem("sanmao-figma-ae-theme")==="dark")document.documentElement.dataset.theme="dark"}catch{}</'+'script>','<script>'+escape(js.text,'script')+'</script></body></html>'].join('\n');
await writeFile(path.join(out,'index.html'),html,'utf8');
await writeFile(path.join(out,'THIRD-PARTY-LICENSES.txt'),licenses.join(''),'utf8');
for(const [source,target] of [['launch-figma-ae-portable.ps1','launch.ps1'],['serve-figma-ae-portable.ps1','serve.ps1'],['stop-figma-ae-portable.ps1','stop.ps1']]) { const script=await readFile(path.join(root,'scripts',source),'utf8'); await writeFile(path.join(out,target),script.charCodeAt(0)===65279?script:String.fromCharCode(65279)+script,'utf8'); }
await writeFile(path.join(out,'Start.bat'),'@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch.ps1"\r\nif errorlevel 1 pause\r\n','ascii');
await writeFile(path.join(out,'Stop.bat'),'@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop.ps1"\r\n','ascii');
const readme=['Figma → AE 动画分层工具 · Windows 便携版','设计与开发：sanmao鸽 · © 2026 sanmao鸽 · 保留所有权利','','完整解压 ZIP 后双击 Start.bat。停止本机服务请双击 Stop.bat。不需要安装 Node、Python 或 AE 插件。','','请始终用 Start.bat 打开固定的本机地址，勿直接打开 index.html。画板素材通过本机服务使用系统代理分块下载，失败后改由浏览器重试。只处理 Figma 的素材临时地址，不传递令牌。勾选记住后即加密保存在当前浏览器，换浏览器、隐私窗口或清除网站数据后需要重新填写。可随时选择“忘记令牌”。','','Figma 链接需要你自己的 Figma API 个人访问令牌；这不是 SANMAO 平台授权。Figma 网页登录不会自动授权独立工具。仅启用 file_content:read 权限；令牌仅发送给 Figma，不发给 SANMAO，也不会写入导出文件。仅在私用电脑上选中“加密记住”。首次拆分通常会消耗 2 次 Figma 接口请求。同一页暂存最近原稿 30 分钟；如遇限流请按提示等待或使用本地 SVG。','','不想用令牌？Figma 桌面版 → Plugins → Development → Import plugin from manifest… → 选择 figma-ae-plugin 文件夹里的 manifest.json。选中画板，运行「sanmao鸽 · AE 保字导出」，保存 SVG 后拖入本工具。也可以在 Figma 手动导出 SVG 时关闭「轮廓化文本 / Outline text」。文字需要选择 AE 动画包并运行脚本才可编辑，已转曲且没有原文的 SVG 无法恢复。','','Figma 官方创建个人访问令牌文档：','https://developers.figma.com/docs/rest-api/authentication/#generate-a-personal-access-token','','下载 AE 动画包后完整解压，将 PSD 和 Import-to-AE.jsx 保留在同一个文件夹。AE 选择 File → Scripts → Run Script File…，选择 Import-to-AE.jsx；每个画板生成 25 fps、10 秒的合成。也可单独下载 PSD，并选择 Composition – Retain Layer Sizes 导入。','','默认「画面保真」：合并复杂效果与蒙版，按真实像素检测遮挡，只把安全的文字层集中到上方。每板最多 5 个文件夹。关闭智能分组可将拆出的像素层平铺导入。PSD 保留像素外观。AE 脚本会根据可读字稿创建原生文字，字体与尺寸匹配后替换简单文字的显示；有复杂效果或字体不匹配时，请在隐藏的 [T backup] 副本改字。已转曲且没有原始字稿、合并在图片或效果组中的字无法单独编辑。工具不添加水印，原稿权利归相应权利人。Figma、Adobe、After Effects 为各自权利人的商标。','','这是可动画素材，不是预置关键帧的成片。AE 选择图层按 P、S 或 R 设置关键帧。模糊、混合等特殊效果可能变化；已合并的图片内容无法恢复为独立图层。'].join('\r\n');
await writeFile(path.join(out,'README.txt'),String.fromCharCode(65279)+readme+'\r\n','utf8');
console.log('Portable app: '+out+' ('+Buffer.byteLength(html,'utf8')+' bytes).');
