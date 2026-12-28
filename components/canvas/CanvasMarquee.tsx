"use client";

import { forwardRef, useImperativeHandle, useRef } from "react";

export type CanvasMarqueeState = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type CanvasMarqueeHandle = {
  update: (marquee: CanvasMarqueeState, selectedCount: number | null) => void;
  clear: () => void;
};

const CanvasMarquee = forwardRef<CanvasMarqueeHandle>(function CanvasMarquee(_, ref) {
  const marqueeRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLSpanElement>(null);
  const dimensionsRef = useRef<HTMLElement>(null);
  const selectedCountRef = useRef<HTMLElement>(null);

  useImperativeHandle(ref, () => ({
    update: (marquee, selectedCount) => {
      const element = marqueeRef.current;
      if (!element) return;

      const width = Math.abs(marquee.w);
      const height = Math.abs(marquee.h);
      const chipVisible = width >= 132 && height >= 40;
      const countVisible = width >= 178 && selectedCount !== null;

      const left = Math.min(marquee.x, marquee.x + marquee.w) + "px";
      const top = Math.min(marquee.y, marquee.y + marquee.h) + "px";
      const widthValue = width + "px";
      const heightValue = height + "px";
      if (element.style.left !== left) element.style.left = left;
      if (element.style.top !== top) element.style.top = top;
      if (element.style.width !== widthValue) element.style.width = widthValue;
      if (element.style.height !== heightValue) element.style.height = heightValue;
      if (element.hidden) element.hidden = false;

      if (chipVisible && dimensionsRef.current) {
        const dimensions = Math.round(width) + " × " + Math.round(height) + " px";
        if (dimensionsRef.current.textContent !== dimensions)
          dimensionsRef.current.textContent = dimensions;
      }
      if (selectedCountRef.current) {
        if (selectedCount !== null) {
          const count = "已选 " + selectedCount + " 个";
          if (selectedCountRef.current.textContent !== count)
            selectedCountRef.current.textContent = count;
        }
        const countHidden = !countVisible;
        if (selectedCountRef.current.hidden !== countHidden)
          selectedCountRef.current.hidden = countHidden;
      }
      if (chipRef.current) {
        const chipHidden = !chipVisible;
        if (chipRef.current.hidden !== chipHidden)
          chipRef.current.hidden = chipHidden;
      }
    },
    clear: () => {
      if (marqueeRef.current) marqueeRef.current.hidden = true;
    },
  }), []);

  return (
    <div ref={marqueeRef} className="canvas-marquee" data-global-tooltip-disabled hidden>
      <svg className="canvas-marquee-outline" aria-hidden="true">
        <rect
          className="canvas-marquee-rail"
          x="0"
          y="0"
          width="100%"
          height="100%"
          rx="15"
          ry="15"
        />
        <rect
          className="canvas-marquee-flow-stroke"
          x="0"
          y="0"
          width="100%"
          height="100%"
          rx="15"
          ry="15"
        />
      </svg>
      <span ref={chipRef} className="canvas-marquee-chip" hidden>
        <i aria-hidden="true" />
        <b ref={dimensionsRef} />
        <small ref={selectedCountRef} hidden />
      </span>
    </div>
  );
});

export default CanvasMarquee;
