"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

type TooltipState = {
  text: string;
  left: number;
  top: number;
  placement: "top" | "bottom";
  preferredPlacement?: "top";
  anchorLeft: number;
  anchorTop: number;
  anchorBottom: number;
};

const ACTION_SELECTOR = 'button[aria-label], a[aria-label], [role="button"][aria-label]';
const TOOLTIP_SELECTOR = "[title]";

export default function GlobalHoverTooltips() {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!tooltip || !tooltipRef.current) return;

    const bounds = tooltipRef.current.getBoundingClientRect();
    const margin = 12;
    const gap = 8;
    const maxLeft = window.innerWidth - margin - bounds.width / 2;
    const left = Math.max(margin + bounds.width / 2, Math.min(maxLeft, tooltip.anchorLeft));
    const aboveSpace = tooltip.anchorTop - gap - margin;
    const belowSpace = window.innerHeight - margin - tooltip.anchorBottom - gap;
    const placement: TooltipState["placement"] = tooltip.preferredPlacement ?? (
      aboveSpace >= bounds.height
        ? "top"
        : belowSpace >= bounds.height
          ? "bottom"
          : aboveSpace >= belowSpace ? "top" : "bottom"
    );
    const top = placement === "top"
      ? Math.max(tooltip.preferredPlacement ? bounds.height : margin + bounds.height, tooltip.anchorTop - gap)
      : Math.min(window.innerHeight - margin - bounds.height, Math.max(margin, tooltip.anchorBottom + gap));

    if (
      Math.abs(left - tooltip.left) < 0.5 &&
      Math.abs(top - tooltip.top) < 0.5 &&
      placement === tooltip.placement
    ) return;

    setTooltip((current) => current === tooltip ? { ...current, left, top, placement } : current);
  }, [tooltip]);

  useEffect(() => {
    const generatedActionTitles = new WeakMap<HTMLElement, string>();
    const generatedTextTitles = new WeakMap<HTMLElement, string>();
    const suppressedTitles = new WeakMap<HTMLElement, string>();
    const observedTextElements = new Set<HTMLElement>();
    let resizeObserver: ResizeObserver | null = null;
    let activeElement: HTMLElement | null = null;
    let showTimer: number | undefined;

    const hasVisibleText = (element: HTMLElement) => /[\p{L}\p{N}]/u.test(element.innerText);
    const isTextTruncated = (element: HTMLElement) => {
      const style = window.getComputedStyle(element);
      const lineClamp = style.getPropertyValue("-webkit-line-clamp") || style.getPropertyValue("line-clamp");
      return (
        (style.textOverflow === "ellipsis" && element.scrollWidth > element.clientWidth + 1) ||
        (Boolean(lineClamp && lineClamp !== "none") && element.scrollHeight > element.clientHeight + 1)
      );
    };
    const shortTooltipLimit = (element: HTMLElement) => {
      const style = window.getComputedStyle(element);
      const lineClamp = style.getPropertyValue("-webkit-line-clamp") || style.getPropertyValue("line-clamp");
      return lineClamp && lineClamp !== "none" || element.tagName === "P" || element.tagName === "BLOCKQUOTE" ? 48 : 80;
    };

    const isCloseTooltip = (value: string | null | undefined) => Boolean(value?.trim().startsWith("关闭"));
    const isCloseAction = (element: HTMLElement) => isCloseTooltip(element.getAttribute("aria-label")) || isCloseTooltip(element.getAttribute("title"));
    // Both title writers must respect the same boundary. Otherwise an icon inside
    // a local tooltip repeatedly gains and loses its title in the observer.
    const skipsGlobalTooltip = (element: HTMLElement) =>
      Boolean(element.closest("[data-global-tooltip-disabled]") || element.closest("[data-tooltip]"));

    const syncActionTooltip = (element: HTMLElement) => {
      if (element === activeElement) return;
      const label = element.getAttribute("aria-label")?.trim();
      const currentTitle = element.getAttribute("title");
      const generatedTitle = generatedActionTitles.get(element);
      if (isCloseAction(element)) {
        if (currentTitle !== null) element.removeAttribute("title");
        element.removeAttribute("data-tooltip");
        generatedActionTitles.delete(element);
        return;
      }
      const skip = skipsGlobalTooltip(element);
      if (skip || element.matches(".sidebar-toggle")) {
        if (currentTitle !== null && (skip || currentTitle === generatedTitle)) {
          element.removeAttribute("title");
        }
        generatedActionTitles.delete(element);
        return;
      }

      if (hasVisibleText(element)) {
        const titleIsTooLong = (currentTitle?.trim().length || 0) > 80;
        if (currentTitle !== null && (!isTextTruncated(element) || titleIsTooLong)) element.removeAttribute("title");
        generatedActionTitles.delete(element);
        return;
      }

      if (generatedTitle !== undefined) {
        if (currentTitle !== generatedTitle) {
          generatedActionTitles.delete(element);
        } else if (label) {
          if (label !== generatedTitle) {
            element.setAttribute("title", label);
            generatedActionTitles.set(element, label);
          }
          return;
        } else {
          element.removeAttribute("title");
          generatedActionTitles.delete(element);
          return;
        }
      }

      if (label && !element.hasAttribute("title")) {
        element.setAttribute("title", label);
        generatedActionTitles.set(element, label);
      }
    };

    const removeGeneratedTextTitle = (element: HTMLElement) => {
      const generatedTitle = generatedTextTitles.get(element);
      if (generatedTitle !== undefined && element.getAttribute("title") === generatedTitle) {
        element.removeAttribute("title");
      }
      generatedTextTitles.delete(element);
    };

    const syncTruncatedTextTooltip = (element: HTMLElement) => {
      if (element === activeElement) return;
      if (isCloseAction(element)) {
        if (observedTextElements.delete(element)) resizeObserver?.unobserve(element);
        removeGeneratedTextTitle(element);
        if (element.hasAttribute("title")) element.removeAttribute("title");
        element.removeAttribute("data-tooltip");
        return;
      }
      if (skipsGlobalTooltip(element)) {
        if (observedTextElements.delete(element)) resizeObserver?.unobserve(element);
        removeGeneratedTextTitle(element);
        if (element.hasAttribute("title")) element.removeAttribute("title");
        return;
      }
      const style = window.getComputedStyle(element);
      const lineClamp = style.getPropertyValue("-webkit-line-clamp") || style.getPropertyValue("line-clamp");
      const hasLineClamp = Boolean(lineClamp && lineClamp !== "none");
      const hasEllipsis = style.textOverflow === "ellipsis";
      const isCandidate = hasEllipsis || hasLineClamp;

      if (!isCandidate) {
        if (observedTextElements.delete(element)) resizeObserver?.unobserve(element);
        removeGeneratedTextTitle(element);
        return;
      }

      if (resizeObserver && !observedTextElements.has(element)) {
        observedTextElements.add(element);
        resizeObserver.observe(element);
      }

      const isTruncated =
        (hasEllipsis && element.scrollWidth > element.clientWidth + 1) ||
        (hasLineClamp && element.scrollHeight > element.clientHeight + 1);
      const text = (element.textContent || "").replace(/\s+/g, " ").trim();
      const fullText = text || element.getAttribute("aria-label")?.trim() || "";
      if (isCloseTooltip(fullText)) {
        if (observedTextElements.delete(element)) resizeObserver?.unobserve(element);
        removeGeneratedTextTitle(element);
        if (element.hasAttribute("title")) element.removeAttribute("title");
        element.removeAttribute("data-tooltip");
        return;
      }
      const maxTooltipLength = shortTooltipLimit(element);
      const shouldShowTooltip = isTruncated && fullText.length > 0 && fullText.length <= maxTooltipLength;
      const currentTitle = element.getAttribute("title");
      const generatedTitle = generatedTextTitles.get(element);

      if (generatedTitle !== undefined) {
        if (currentTitle !== generatedTitle) {
          generatedTextTitles.delete(element);
        } else if (shouldShowTooltip) {
          if (fullText !== generatedTitle) {
            element.setAttribute("title", fullText);
            generatedTextTitles.set(element, fullText);
          }
          return;
        } else {
          removeGeneratedTextTitle(element);
          return;
        }
      }

      if (shouldShowTooltip && !element.hasAttribute("title")) {
        element.setAttribute("title", fullText);
        generatedTextTitles.set(element, fullText);
      }
    };

    const syncVisibleTextTooltip = (element: HTMLElement) => {
      if (element === activeElement) return;
      if (!element.hasAttribute("title") && !element.hasAttribute("data-tooltip")) return;
      if (isCloseAction(element)) {
        if (element.hasAttribute("title")) element.removeAttribute("title");
        element.removeAttribute("data-tooltip");
        generatedActionTitles.delete(element);
        generatedTextTitles.delete(element);
        return;
      }
      const visibleText = hasVisibleText(element);
      if (element.hasAttribute("data-tooltip") && visibleText && !isTextTruncated(element)) {
        element.removeAttribute("data-tooltip");
      }
      if (element.closest("[data-tooltip]")) return;
      const isDisabled = Boolean(element.closest("[data-global-tooltip-disabled]"));
      if (!isDisabled && !visibleText) return;

      const textLength = (element.textContent || "").replace(/\s+/g, " ").trim().length;
      const titleLength = element.getAttribute("title")?.trim().length || 0;
      const limit = shortTooltipLimit(element);
      if (!isDisabled && isTextTruncated(element) && textLength <= limit && titleLength <= limit) return;

      if (element.hasAttribute("title")) element.removeAttribute("title");
      generatedActionTitles.delete(element);
      generatedTextTitles.delete(element);
    };

    const syncElement = (element: Element) => {
      if (!(element instanceof HTMLElement)) return;
      if (element === activeElement && isCloseAction(element)) dismissTooltip();
      if (element.matches(ACTION_SELECTOR)) syncActionTooltip(element);
      syncVisibleTextTooltip(element);
      syncTruncatedTextTooltip(element);
    };

    const syncTree = (node: Node) => {
      if (!(node instanceof Element)) return;
      syncElement(node);
      node.querySelectorAll("*").forEach(syncElement);
    };

    const syncAncestors = (node: Node) => {
      let element = node instanceof Element ? node : node.parentElement;
      // Changes to live readouts must not measure text up to the entire workspace.
      if (element?.closest("[data-global-tooltip-disabled]")) return;
      for (let depth = 0; element && depth < 6; depth += 1, element = element.parentElement) {
        syncElement(element);
      }
    };

    const unobserveTree = (node: Node) => {
      if (!(node instanceof Element)) return;
      const elements = [node, ...node.querySelectorAll("*")];
      for (const candidate of elements) {
        if (candidate instanceof HTMLElement && observedTextElements.delete(candidate)) {
          resizeObserver?.unobserve(candidate);
        }
      }
    };

    const findTooltipElement = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return null;
      const element = target.closest<HTMLElement>(TOOLTIP_SELECTOR);
      if (!(element instanceof HTMLElement)) return null;
      if (isCloseAction(element) || skipsGlobalTooltip(element)) return null;
      if (hasVisibleText(element) && (!isTextTruncated(element) || (element.textContent || "").trim().length > shortTooltipLimit(element))) return null;
      return element;
    };

    const tooltipTextFor = (element: HTMLElement) =>
      element.getAttribute("title")?.trim() || element.getAttribute("aria-label")?.trim() || "";

    const dismissTooltip = () => {
      if (showTimer !== undefined) {
        window.clearTimeout(showTimer);
        showTimer = undefined;
      }
      const previousElement = activeElement;
      activeElement = null;
      if (previousElement) {
        const title = suppressedTitles.get(previousElement);
        if (title && !previousElement.hasAttribute("title")) previousElement.setAttribute("title", title);
        suppressedTitles.delete(previousElement);
        syncActionTooltip(previousElement);
        syncTruncatedTextTooltip(previousElement);
      }
      setTooltip(null);
    };

    const scheduleTooltip = (element: HTMLElement) => {
      if (activeElement === element) return;
      dismissTooltip();
      activeElement = element;
      const title = element.getAttribute("title")?.trim();
      if (title) {
        suppressedTitles.set(element, title);
        element.removeAttribute("title");
      }

      showTimer = window.setTimeout(() => {
        showTimer = undefined;
        if (activeElement !== element || !element.isConnected) return;
        const text = suppressedTitles.get(element) || tooltipTextFor(element);
        if (!text) {
          dismissTooltip();
          return;
        }
        const rect = element.getBoundingClientRect();
        const center = rect.left + rect.width / 2;
        const preferredPlacement = element.getAttribute("data-global-tooltip-placement") === "top" ? "top" : undefined;
        const placement: TooltipState["placement"] = preferredPlacement ?? (rect.top > 56 ? "top" : "bottom");
        const top = placement === "top" ? Math.max(8, rect.top - 8) : Math.min(window.innerHeight - 8, rect.bottom + 8);
        setTooltip({ text, left: center, top, placement, preferredPlacement, anchorLeft: center, anchorTop: rect.top, anchorBottom: rect.bottom });
      }, 420);
    };

    const handlePointerOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const element = findTooltipElement(event.target);
      if (element) scheduleTooltip(element);
    };

    const handlePointerOut = (event: PointerEvent) => {
      if (activeElement && event.relatedTarget instanceof Node && activeElement.contains(event.relatedTarget)) return;
      dismissTooltip();
    };

    const handleFocusIn = (event: FocusEvent) => {
      const element = findTooltipElement(event.target);
      if (element) scheduleTooltip(element);
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (activeElement && event.relatedTarget instanceof Node && activeElement.contains(event.relatedTarget)) return;
      dismissTooltip();
    };

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (entry.target instanceof HTMLElement) syncTruncatedTextTooltip(entry.target);
        }
      });
    }

    syncTree(document.body);
    const mutationObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          if (record.target instanceof HTMLElement) syncElement(record.target);
          if (record.attributeName === "class") syncTree(record.target);
          continue;
        }
        if (record.type === "characterData") {
          syncAncestors(record.target);
          continue;
        }
        record.removedNodes.forEach(unobserveTree);
        record.addedNodes.forEach(syncTree);
        syncAncestors(record.target);
      }
    });
    mutationObserver.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-label", "class", "data-tooltip", "title", "data-global-tooltip-disabled", "data-global-tooltip-placement"],
    });
    document.addEventListener("pointerover", handlePointerOver);
    document.addEventListener("pointerout", handlePointerOut);
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleFocusOut);
    window.addEventListener("scroll", dismissTooltip, true);
    window.addEventListener("resize", dismissTooltip);

    return () => {
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      observedTextElements.clear();
      document.removeEventListener("pointerover", handlePointerOver);
      document.removeEventListener("pointerout", handlePointerOut);
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleFocusOut);
      window.removeEventListener("scroll", dismissTooltip, true);
      window.removeEventListener("resize", dismissTooltip);
      if (showTimer !== undefined) window.clearTimeout(showTimer);
      if (activeElement) {
        const title = suppressedTitles.get(activeElement);
        if (title && !activeElement.hasAttribute("title")) activeElement.setAttribute("title", title);
      }
    };
  }, []);

  return tooltip ? (
    <div
      ref={tooltipRef}
      className="global-hover-tooltip"
      role="tooltip"
      data-placement={tooltip.placement}
      style={{ left: tooltip.left, top: tooltip.top }}
    >
      {tooltip.text}
    </div>
  ) : null;
}
