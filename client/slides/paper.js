// `cinchweb slides print` runs this in the print view of a deck, which has a page for each slide.
// It counts the pages once everything is in its place, or the slides on a handout.
//
// Chrome puts a JPEG into a PDF as it is, and any other picture without compressing it much, so
// that a deck with 40 photos comes to 100 MB. So photos become JPEGs here, with two pixels for
// each one of the slide, and the same deck has 10 MB. Drawings and pictures that one can see
// through stay as they are.
async function paper(handout) {
  const pause = (time) => new Promise((done) => setTimeout(done, time));
  for (let i = 0; !document.querySelector(".reveal.ready .pdf-page"); i++) {
    if (i === 200) return { problem: "no slides came up within ten seconds" };
    await pause(50);
  }
  for (const one of document.images) one.loading = "eager";
  // In a PDF, "ﬂ" is a character of its own, and not every reader finds "flour" with it.
  const plain = document.createElement("style");
  plain.textContent = "* { font-variant-ligatures: none !important }";
  document.head.append(plain);
  await document.fonts.ready;

  // Scripts of the site can still be at work. They have half a second without a change, or five in
  // all.
  await new Promise((done) => {
    let quiet;
    const later = () => {
      clearTimeout(quiet);
      quiet = setTimeout(done, 500);
    };
    new MutationObserver(later).observe(document, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    new PerformanceObserver(later).observe({ type: "resource" });
    later();
    setTimeout(done, 5000);
  });

  const pages = [...document.querySelectorAll(".pdf-page")];
  /** The pages of each slide: one, and another for each of its steps. */
  const slides = [];
  for (let i = 0; i < pages.length; i += slides.at(-1).length) {
    const steps = [...pages[i].querySelectorAll(".fragment")].map(
      (one) => one.dataset.fragmentIndex,
    );
    slides.push(pages.slice(i, i + 1 + (handout ? 0 : new Set(steps).size)));
  }

  // Reveal hides all slides but the first from screen readers, and Chrome leaves what they can't
  // read out of the structure and the outline of a PDF. A slide with steps is in the outline once.
  for (const page of pages) page.querySelector("section").removeAttribute("aria-hidden");
  for (const page of slides.flatMap(([, ...more]) => more))
    for (const heading of page.querySelectorAll("h1, h2, h3, h4, h5, h6"))
      heading.role = "paragraph";

  // In a PDF, a link to a slide leads to its page, and one to another page of the site to its
  // address on the web. If the site has none, there's no link.
  const home = document.querySelector("link[rel=canonical]")?.href;
  const isOnlyHere = /(^|\.)localhost$|^127\./.test(location.hostname);
  for (const link of document.querySelectorAll(".reveal a[href]")) {
    if (link.origin !== location.origin) continue;
    if (link.getAttribute("href").startsWith("#")) {
      const name = link.hash.replace(/^#\/?/, "");
      const slide = slides[name - 1]?.[0].querySelector("section") ?? document.getElementById(name);
      if (!slide) continue;
      slide.id ||= `slide-${name}`;
      link.href = `#${slide.id}`;
    } else if (home) link.href = new URL(link.pathname + link.search + link.hash, home).href;
    else if (isOnlyHere) link.removeAttribute("href");
  }

  // On a handout, a slide is only 88 mm wide.
  const density = handout ? 1 : 2;
  /** A picture as the address of a JPEG, or undefined if it shouldn't be one.
   * @param {number} scale From its own pixels to those of the slide */
  const photo = async (image, scale, filter = "none") => {
    if (!image.naturalWidth || /^data:image\/svg|\.svg([?#]|$)/i.test(image.src)) return undefined;
    const size = Math.min(1, density * scale);
    const sheet = new OffscreenCanvas(
      Math.ceil(image.naturalWidth * size),
      Math.ceil(image.naturalHeight * size),
    );
    const { width, height } = sheet;
    const context = sheet.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return undefined;
    if (filter !== "none") {
      context.filter = filter.replace(
        /blur\(([\d.]+)px\)/,
        (_, by) => `blur(${(by * size) / scale}px)`,
      );
      context.drawImage(image, 0, 0, width, height);
    }
    return URL.createObjectURL(await sheet.convertToBlob({ type: "image/jpeg", quality: 0.85 }));
  };
  const load = async (address) => {
    const image = new Image();
    image.src = address;
    await image.decode().catch(() => {});
    return image;
  };

  await Promise.all(
    [...document.querySelectorAll(".pdf-page img")].map(async (image) => {
      await image.decode().catch(() => {});
      const { width, height } = image.getBoundingClientRect();
      const fits = getComputedStyle(image).objectFit === "contain" ? Math.min : Math.max;
      const scale = fits(width / image.naturalWidth, height / image.naturalHeight);
      const address = await photo(image, scale);
      if (!address) return;
      image
        .closest("picture")
        ?.querySelectorAll("source")
        .forEach((one) => one.remove());
      image.removeAttribute("srcset");
      image.src = address;
      await image.decode();
    }),
  );
  await Promise.all(
    [...document.querySelectorAll(".pdf-page, .pdf-page *")].map(async (one) => {
      const { backgroundImage, backgroundSize, filter } = getComputedStyle(one);
      const [, given] = /^url\("([^"]+)"\)$/.exec(backgroundImage) ?? [];
      const fits = { contain: Math.min, cover: Math.max }[backgroundSize];
      if (!given || !fits) return;
      const image = await load(given);
      const { offsetWidth, offsetHeight } = one;
      const scale = fits(offsetWidth / image.naturalWidth, offsetHeight / image.naturalHeight);
      const address = await photo(image, scale, filter);
      if (!address) return;
      await load(address);
      one.style.backgroundImage = `url("${address}")`;
      one.style.filter = "none";
    }),
  );
  if (!handout) return { count: document.querySelectorAll(".pdf-page, .speaker-notes-pdf").length };

  // Three slides on a sheet of A4 paper, with the notes beside them. A slide with more notes takes
  // more room, so nothing is cut off.
  /** The colour that shows through an element. */
  const ground = (element) => {
    const { backgroundColor } = getComputedStyle(element);
    const isClear = /^rgba\(.*, 0\)$/.test(backgroundColor);
    if (!isClear) return backgroundColor;
    return element.parentElement ? ground(element.parentElement) : "white";
  };
  const looks = pages.map((page) => ({
    background: ground(page),
    colorScheme: getComputedStyle(page).colorScheme,
  }));
  const style = document.createElement("style");
  style.textContent = `
    @page { size: A4 landscape; margin: 10mm }
    html, body, .reveal, .reveal .slides {
      display: block !important;
      width: auto !important;
      height: auto !important;
      overflow: visible !important;
      background: white !important;
      color-scheme: light !important;
    }
    .handout-row {
      display: grid;
      grid-template-columns: 88mm 1fr;
      column-gap: 5mm;
      align-items: start;
      min-height: 59.5mm;
      margin-block-end: 5mm;
      break-inside: avoid;
    }
    .handout-row:last-child { margin-block-end: 0 }
    .handout-slide {
      width: 88mm;
      height: 49.5mm;
      overflow: hidden;
      outline: 0.4pt solid #a0a0a0;
    }
    .handout-slide > .pdf-page {
      width: 1280px !important;
      height: 720px !important;
      transform: scale(calc(88 / 25.4 * 96 / 1280));
      transform-origin: top left;
      break-after: auto !important;
    }
    .handout-notes {
      max-inline-size: 80ch;
      color: #1a1a1a;
      font: 10pt / 1.4 var(--r-main-font, sans-serif);
      text-align: start;
    }
    .handout-notes > * { margin-block: 0 0.6em }
  `;
  document.head.append(style);
  // Moved like this, a frame in a slide keeps what it shows.
  const move = (element, to) => (to.moveBefore ? to.moveBefore(element, null) : to.append(element));
  for (const [i, page] of pages.entries()) {
    const row = document.createElement("div");
    const slide = document.createElement("div");
    row.className = "handout-row";
    slide.className = "handout-slide";
    page.before(row);
    row.append(slide);
    const notes = page.nextElementSibling;
    if (notes?.matches(".speaker-notes-pdf")) {
      move(notes, row);
      notes.className = "handout-notes";
      notes.removeAttribute("data-layout");
    }
    move(page, slide);
    Object.assign(page.style, looks[i]);
  }
  return { count: pages.length };
}
