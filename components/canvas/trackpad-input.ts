type MiddleButtonEvent = {
  button: number;
  buttons: number;
  preventDefault: () => void;
  stopPropagation: () => void;
};

export function startCanvasMiddleButtonPan(
  event: MiddleButtonEvent,
  startPan: () => boolean,
) {
  if (event.button !== 1 && (event.buttons & 4) === 0) return false;
  if (!startPan()) return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

export function shouldCanvasPanWithWheel(
  deltaMode: number,
  deltaX: number,
  deltaY: number,
  wheelDeltaY?: number,
) {
  if (deltaMode !== 0 || (deltaX === 0 && deltaY === 0)) return false;
  // Any horizontal movement is a two-axis gesture, so keep it as a pan.
  if (deltaX !== 0) return true;
  // Chromium exposes classic wheel ticks through wheelDeltaY even when the OS
  // scales deltaY to a smaller pixel distance. Precise trackpad events report
  // matching pixel magnitudes, so compare both signals instead of guessing
  // from common pixel sizes such as 40 or 100.
  if (wheelDeltaY !== undefined && wheelDeltaY !== 0)
    return !isDiscreteMouseWheelEvent(deltaY, wheelDeltaY);
  // Without a device tick signal, a vertical pixel wheel event is ambiguous.
  // Leave it to the canvas zoom handler so ordinary mouse wheels never get
  // captured as a pan. Horizontal/diagonal gestures were handled above.
  return false;
}

function isDiscreteMouseWheelEvent(deltaY: number, wheelDeltaY: number) {
  const tickMagnitude = Math.abs(wheelDeltaY);
  if (!isDiscreteMouseWheelStep(tickMagnitude, 120)) return false;
  return Math.abs(deltaY) === 120 || Math.abs(tickMagnitude - Math.abs(deltaY)) > 1;
}

function isDiscreteMouseWheelStep(value: number, step: number) {
  const magnitude = Math.abs(value);
  return magnitude >= step && Number.isInteger(magnitude / step);
}

export function panCanvasCameraByWheel<T extends { x: number; y: number }>(
  camera: T,
  deltaX: number,
  deltaY: number,
): T {
  return { ...camera, x: camera.x - deltaX, y: camera.y - deltaY };
}

type CanvasTrackpadWheelEvent = {
  deltaMode: number;
  deltaX: number;
  deltaY: number;
  wheelDeltaY?: number;
  preventDefault: () => void;
  stopPropagation: () => void;
};

export function handleCanvasTrackpadPanWheel(
  event: CanvasTrackpadWheelEvent,
  pan: (deltaX: number, deltaY: number) => void,
) {
  if (!shouldCanvasPanWithWheel(
    event.deltaMode,
    event.deltaX,
    event.deltaY,
    event.wheelDeltaY,
  ))
    return false;
  event.preventDefault();
  event.stopPropagation();
  pan(event.deltaX, event.deltaY);
  return true;
}

export const TRACKPAD_PINCH_ZOOM_SENSITIVITY = 0.0032;

export function trackpadPinchZoomFactor(deltaY: number) {
  return Math.exp(-deltaY * TRACKPAD_PINCH_ZOOM_SENSITIVITY);
}

export function mediaViewerWheelZoom(
  zoom: number,
  deltaY: number,
  pinch: boolean,
) {
  if (pinch) return zoom * trackpadPinchZoomFactor(deltaY);
  return zoom + (deltaY < 0 ? 0.1 : -0.1);
}

type MediaViewerWheelEvent = {
  deltaY: number;
  ctrlKey: boolean;
  metaKey: boolean;
  clientX: number;
  clientY: number;
  preventDefault: () => void;
  stopPropagation: () => void;
};

export function handleMediaViewerWheel(
  event: MediaViewerWheelEvent,
  zoom: number,
  updateZoom: (value: number, focus: { x: number; y: number }) => void,
) {
  event.preventDefault();
  event.stopPropagation();
  updateZoom(
    mediaViewerWheelZoom(zoom, event.deltaY, event.ctrlKey || event.metaKey),
    { x: event.clientX, y: event.clientY },
  );
}

export function shouldCanvasInterceptModifiedWheel(
  modified: boolean,
  overMediaViewer: boolean,
) {
  return modified && !overMediaViewer;
}

/** Own pinch zoom while the canvas is active, including its body portals. */
export function bindCanvasPinchZoom(
  ownerDocument: Document,
  zoomAt: (clientX: number, clientY: number, factor: number) => void,
) {
  const handleWheel = (event: WheelEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!shouldCanvasInterceptModifiedWheel(
      event.ctrlKey || event.metaKey,
      Boolean(target?.closest(".media-viewer-stage")),
    )) return;

    // This must run before React's passive wheel handlers and before portal
    // controls stop propagation. Ordinary scrolling remains with the control.
    event.preventDefault();
    // Modal workbenches (including 360° and video editing) keep their own
    // gesture handlers without zooming the browser or the canvas behind them.
    if (target?.closest(".canvas-modal-backdrop")) return;
    event.stopPropagation();
    zoomAt(event.clientX, event.clientY, trackpadPinchZoomFactor(event.deltaY));
  };
  ownerDocument.addEventListener("wheel", handleWheel, {
    capture: true,
    passive: false,
  });
  return () => ownerDocument.removeEventListener("wheel", handleWheel, true);
}
