sanmao鸽 · AE 保字导出（Figma 本地开发插件）

插件在 Figma 内本地只读导出你选中的画板。保留原生 <text> 并用同画板、同名节点的 Figma 外观字形作像素备份；不访问 REST API，不读取令牌、不上传设计内容。

首次使用：完整解压插件 ZIP。在 Figma 桌面版 → Plugins → Development → Import plugin from manifest… 选择本文件夹中的 manifest.json。

使用：在画布选中不超过 48 个画板，运行「sanmao鸽 · AE 保字导出」，逐个点击文件名保存 SVG。回到「Figma → AE 动画分层」点击「本地 SVG」，选择已导出的文件，建议用「画面保真」或「动画元素」，下载「AE 动画包」。完整解压后，在 AE → 文件 → 脚本 → 运行脚本文件，选择 Import-to-AE.jsx。单独的 PSD 只保留像素外观。

图层 ID 重复或形状结构不一致时，字形匹配会安全跳过，SVG 仍保留原生 <text>；在 AE 中，[T] 是可编辑文字；复杂效果或缺少字体时，在 [T backup] 改字，再打开它并关闭对应像素层。已经转曲或扁平化成图片的旧字稿，无法从 SVG 还原原始字符。工具不会猜字。

设计与开发：sanmao鸽 · © 2026 sanmao鸽。Figma 为各自权利人的商标；本工具不隶属 Figma。
