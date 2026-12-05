"use client";

import { useEffect } from "react";
import { translateFr } from "@/lib/fr/i18n/translate";

/**
 * Fork addition: French UI without editing upstream components.
 *
 * After hydration, walks the DOM and replaces English UI strings (text nodes and the
 * placeholder / title / aria-label / alt attributes) with their French translation from
 * src/lib/fr/i18n/dictionary.ts, then keeps doing so for every DOM change (MutationObserver).
 * Only nodeValue / attribute values are changed, never nodes, so React keeps working: when
 * React writes an English value again, the observer translates it again.
 *
 * Anything inside an element marked data-no-translate, and inputs, textareas, code and
 * editable areas, is left untouched. In development, untranslated strings are collected in
 * window.__frMissing to help complete the dictionary.
 */

const ATTRIBUTES = ["placeholder", "title", "aria-label", "alt"] as const;
// <select> is skipped for text nodes; its <option> labels are handled in translateAttributes.
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "CODE", "PRE", "TEXTAREA", "INPUT", "SELECT", "SVG"]);
const IS_DEV = process.env.NODE_ENV !== "production";

function isSkipped(el: Element | null): boolean {
  for (let cur = el; cur; cur = cur.parentElement) {
    if (SKIP_TAGS.has(cur.tagName.toUpperCase())) return true;
    if (cur.hasAttribute("data-no-translate")) return true;
    if ((cur as HTMLElement).isContentEditable) return true;
  }
  return false;
}

function recordMissing(text: string) {
  if (!IS_DEV) return;
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 2 || !/[A-Za-z]{3,}/.test(t)) return;
  const w = window as any;
  (w.__frMissing ||= new Set<string>()).add(t);
}

/**
 * React attaches a "__reactFiber$..." property to every element it renders or hydrates.
 * Server-rendered HTML that React has not hydrated yet (streamed Suspense boundaries) must
 * not be touched, or hydration fails with a text mismatch: such nodes are retried later.
 * Bonus: HTML injected with dangerouslySetInnerHTML (job descriptions) has no fiber either,
 * so user content is never translated.
 */
function isReactManaged(el: Element): boolean {
  for (const key in el) {
    if (key.startsWith("__reactFiber$")) return true;
  }
  return false;
}

/** Set when text was left alone because React had not hydrated it yet: another sweep is needed. */
let waitingForHydration = false;

function translateTextNode(node: Text) {
  const value = node.nodeValue;
  if (!value || !value.trim()) return;
  const parent = node.parentElement;
  if (!parent || isSkipped(parent)) return;
  if (!isReactManaged(parent)) {
    // Hydration does not change the DOM, so the observer would never see this text again.
    if (translateFr(value) !== null) waitingForHydration = true;
    return;
  }
  const translated = translateFr(value);
  if (translated === null) {
    recordMissing(value);
    return;
  }
  if (translated !== value) node.nodeValue = translated;
}

function translateAttributes(el: Element) {
  if (!isReactManaged(el) || el.closest("[data-no-translate]")) return;
  for (const attr of ATTRIBUTES) {
    const value = el.getAttribute(attr);
    if (!value) continue;
    const translated = translateFr(value);
    if (translated === null) recordMissing(value);
    else if (translated !== value) el.setAttribute(attr, translated);
  }
  // <option> text is a text node, but its parent <select> is skipped: handle it here.
  if (el.tagName === "OPTION" && el.textContent) {
    const translated = translateFr(el.textContent);
    if (translated && translated !== el.textContent) el.textContent = translated;
  }
}

function translateTree(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  translateAttributes(el);
  el.querySelectorAll("[placeholder],[title],[aria-label],[alt],option").forEach(translateAttributes);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = walker.nextNode())) translateTextNode(n as Text);
}

function translateDocumentTitle() {
  const t = translateFr(document.title);
  if (t && t !== document.title) document.title = t;
}

export function FrenchTranslator() {
  useEffect(() => {
    document.documentElement.lang = "fr";
    translateTree(document.body);
    translateDocumentTitle();
    document.documentElement.classList.remove("fr-i18n-pending");

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "characterData") translateTextNode(m.target as Text);
        else if (m.type === "attributes") translateAttributes(m.target as Element);
        else m.addedNodes.forEach(translateTree);
      }
      translateDocumentTitle();
    });
    // Streamed parts of the page hydrate after this first pass (much later on a slow phone):
    // sweep again while some translatable text is still waiting for React, for up to 60 s.
    const timers: number[] = [];
    const sweep = (attempt: number) => {
      waitingForHydration = false;
      translateTree(document.body);
      if (waitingForHydration && attempt < 60) timers.push(window.setTimeout(() => sweep(attempt + 1), attempt < 5 ? 250 * (attempt + 1) : 1000));
    };
    timers.push(window.setTimeout(() => sweep(0), 250));
    // Back to a tab or a page restored from the back/forward cache: sweep again.
    const onShow = () => {
      if (document.visibilityState === "visible") sweep(0);
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pageshow", onShow);

    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...ATTRIBUTES],
    });
    const titleEl = document.querySelector("title");
    if (titleEl) observer.observe(titleEl, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      timers.forEach((t) => window.clearTimeout(t));
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

  return null;
}

/**
 * Hides the page until the first translation pass (no flash of English), with a 1.5 s safety
 * net so a script error can never leave the page blank. Rendered in <head>.
 */
export const FR_PENDING_SCRIPT = `(function(){var d=document.documentElement;d.classList.add('fr-i18n-pending');setTimeout(function(){d.classList.remove('fr-i18n-pending')},1500);})();`;
export const FR_PENDING_STYLE = `html.fr-i18n-pending body{visibility:hidden}`;
