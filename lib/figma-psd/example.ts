import type { ArtworkSource } from '@/packages/contracts/figma-psd';

// Original vector example. It exercises the real SVG, PSD and AE paths without credentials.
export const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="space" x2="0.85" y2="1"><stop stop-color="#191d47"/><stop offset="1" stop-color="#352667"/></linearGradient>
    <linearGradient id="sun" x1=".28" y1="0" x2=".7" y2="1"><stop stop-color="#ffdea0"/><stop offset=".5" stop-color="#ff8363"/><stop offset="1" stop-color="#b64386"/></linearGradient>
    <clipPath id="sphere"><circle cx="884" cy="341" r="246"/></clipPath>
  </defs>
  <g id="深空背景">
  <rect id="深空底色" width="1280" height="720" fill="url(#space)"/>
  <path id="星群" fill="#fff4dd" d="M78 493h4v4h-4zM267 88h5v5h-5zM405 154h5v5h-5zM1063 88h6v6h-6zM800 628h5v5h-5zM548 583h6v6h-6zM1157 476h6v6h-6zM573 164h5v5h-5zM424 465h4v4h-4zM97 161h5v5h-5zM1216 279h5v5h-5zM352 584h4v4h-4zM1209 600h5v5h-5z"/>
  </g>
  <g id="行星与轨道">
  <g id="星环" transform="rotate(-24 884 341)" fill="none" stroke="#ffeecc" stroke-width="9">
    <ellipse id="后方轨道" cx="884" cy="341" rx="392" ry="104"/>
  </g>
  <circle id="行星" cx="884" cy="341" r="246" fill="url(#sun)"/>
  <g id="云带" clip-path="url(#sphere)" opacity=".32" fill="#ffe4b8"><path d="M616 240 Q882 380 1150 122 L1150 184 Q824 392 616 279Z"/><path d="M630 327 Q821 406 1152 239 L1152 255 Q801 417 630 342Z"/></g>
  <path id="前方轨道" transform="rotate(-24 884 341)" d="M492 341 A392 104 0 0 0 1276 341" fill="none" stroke="#ffeecc" stroke-width="9"/>
  <circle id="卫星" cx="1073" cy="554" r="47" fill="#9bbdff"/>
  <path id="十字星" fill="#fff4dd" d="M577 212 Q578 241 611 248 Q581 249 577 284 Q573 251 542 248 Q573 244 577 212Z"/>
  </g>
  <g id="标题文字">
  <text id="主标题" x="78" y="335" font-family="Arial" font-weight="bold" font-size="140" letter-spacing="-7" fill="#fff3db">ORBIT</text>
  <text id="中文标题" x="88" y="414" font-family="Microsoft YaHei" font-size="46" letter-spacing="14" fill="#fff3db">环行计划</text>
  </g>
  <path id="地平线" fill="#111332" d="M0 590 229 652 423 611 693 681 953 655 1280 569V720H0Z"/>
</svg>`;
export const sampleBoard: ArtworkSource = { name: '环行计划', async read() { return sampleSvg; } };
