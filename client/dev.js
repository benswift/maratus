// For pages during development: reload them after a change, and display the errors if they can't be
// built.
(() => {
  const here = (address) => {
    const path = new URL(address, location.href).pathname;
    try {
      return decodeURIComponent(path);
    } catch {
      return path;
    }
  };
  /** The number of changes on the server when this page was created */
  const { changes } = document.currentScript.dataset;
  const source = new EventSource("/_maratus/changes");
  let lost = false, told = false;
  source.onerror = () => { lost = true; };
  source.onopen = async () => {
    if (lost) return location.reload();
    // There may have been a change before the connection was open.
    const now = await fetch("/_maratus/now").then((answer) => answer.json()).catch(() => {});
    // The page is being closed, or the server has just ended.
    if (!now) return;
    if (now.changes !== changes) return location.reload();
    if (!told) show(now.problems);
  };

  source.addEventListener("changed", (event) => {
    const changed = new Set(JSON.parse(event.data));
    // The pages in frames are included, unless they're from another site.
    const pages = [document, ...[...document.querySelectorAll("iframe")].flatMap((frame) => frame.contentDocument ?? [])];
    const styles = pages.flatMap((page) => [...page.querySelectorAll('link[rel~="stylesheet"]')]).filter((link) => changed.has(here(link.href)));
    const fresh = new Set(styles.map((link) => here(link.href)));
    const used = pages.flatMap((page) => page.defaultView.performance.getEntriesByType("resource")).filter((one) => one.name.startsWith(location.origin + "/")).map((one) => here(one.name));
    if (changed.has(here(location.href)) || used.some((name) => changed.has(name) && !fresh.has(name))) return location.reload();
    for (const link of styles) {
      const next = link.cloneNode();
      const address = new URL(link.href);
      address.searchParams.set("changed", Date.now());
      next.href = address;
      next.addEventListener("load", () => link.remove(), { once: true });
      link.after(next);
    }
  });

  const show = (text) => {
    document.querySelector("maratus-problems")?.remove();
    if (!text) return;
    const box = document.createElement("maratus-problems");
    const root = box.attachShadow({ mode: "open" });
    // Inline styles can be forbidden for a page by a content security policy, but not a style sheet
    // like this one.
    const styles = new CSSStyleSheet();
    styles.replaceSync(`
      :host { position: fixed; inset: auto 0 0 0; z-index: 2147483647; }
      div { max-height: 70vh; overflow: auto; padding: 1rem 1.25rem; color: #fff; background: #3b0d11; border-top: 4px solid #ff6b6b; font: 14px/1.5 ui-monospace, monospace; }
      pre { margin: 0; white-space: pre-wrap; font: inherit; }`);
    root.adoptedStyleSheets = [styles];
    root.innerHTML = '<div role="alert"><pre></pre></div>';
    root.querySelector("pre").textContent = text;
    document.documentElement.append(box);
  };
  source.addEventListener("problems", (event) => {
    told = true;
    show(JSON.parse(event.data));
  });
})();
