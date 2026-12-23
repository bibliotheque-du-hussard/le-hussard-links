import {
  dedupeBookLinks,
  filterCatalogBooks,
  getAmazonLinks,
  groupBooksByVideo,
  matchesSearchQuery,
  normalize,
} from "./catalog-search.js";
import { getLoopedScrollPosition } from "./carousel-loop.js";
import { GIBERNE_BOOKS } from "./giberne-books.js";

const dataUrl = "data/le-hussard-links.json";
const searchDebounceMs = 350;
const skeletonCardCount = 6;

const state = {
  data: null,
  videos: new Map(),
  query: "",
  searchTracked: false,
  mode: "all", // "all" | "authors" | "videos"
  selectedAuthor: null,
  selectedVideo: null,
  videoSort: { field: "date", dir: "desc" }, // field: "alpha" | "date"; dir: "asc" | "desc"
};

const bookGrid = document.querySelector("#bookGrid");
const resultCount = document.querySelector("#resultCount");
const searchInput = document.querySelector("#searchInput");
const searchBox = document.querySelector("#catalogue .search-box");
const searchControls = document.querySelector("#catalogue .controls");
const toolbar = document.querySelector("#catalogue");
const template = document.querySelector("#bookCardTemplate");
const giberneCarousel = document.querySelector("#giberneCarousel");
const giberneTrack = document.querySelector("#giberneTrack");
const giberneToggle = document.querySelector("#giberneToggle");
const giberneEmpty = document.querySelector("#giberneEmpty");
const facetList = document.querySelector("#facetList");
const browseModes = document.querySelector(".browse-modes");
const facetSort = document.querySelector("#facetSort");
const sortDir = document.querySelector("#sortDir");
// Assigned by setupSearchDock; lets a browse-mode change re-evaluate docking.
let refreshSearchDock = () => {};

const formatDate = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long",
  timeStyle: "short",
});

function slugify(value) {
  return normalize(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function track(eventName, properties = {}) {
  const cleanProperties = Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined && value !== ""),
  );

  window.posthog?.capture?.(eventName, cleanProperties);
}

function trackExternalNavigation(properties) {
  track("external navigation triggered", properties);
}

function debounce(callback, delay) {
  let timeoutId;

  return (...args) => {
    window.clearTimeout(timeoutId);
    timeoutId = window.setTimeout(() => callback(...args), delay);
  };
}

function createGiberneBookLink(book, duplicate = false) {
  const link = document.createElement("a");
  link.className = "giberne-book";
  link.href = book.url;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.dataset.trackDestinationType = "website";
  link.dataset.trackDestination = "la_giberne_book";
  link.dataset.trackSurface = "giberne_carousel";
  link.dataset.trackItemId = `la-giberne-${book.id}`;
  link.dataset.trackItemTitle = book.title;
  link.dataset.giberneBookId = String(book.id);
  if (duplicate) {
    link.tabIndex = -1;
  }

  const cover = document.createElement("img");
  cover.src = book.cover;
  cover.alt = duplicate ? "" : `Couverture de ${book.title}`;
  cover.loading = "lazy";
  cover.decoding = "async";

  const copy = document.createElement("span");
  copy.className = "giberne-book-copy";

  const title = document.createElement("strong");
  title.textContent = book.title;

  const author = document.createElement("span");
  author.textContent = book.author;

  copy.append(title, author);
  link.append(cover, copy);
  return link;
}

function renderGiberneCarousel() {
  const leadingSet = document.createElement("div");
  leadingSet.className = "giberne-set";
  leadingSet.setAttribute("aria-hidden", "true");
  leadingSet.append(...GIBERNE_BOOKS.map((book) => createGiberneBookLink(book, true)));

  const primarySet = document.createElement("div");
  primarySet.className = "giberne-set";
  primarySet.append(...GIBERNE_BOOKS.map((book) => createGiberneBookLink(book)));

  const trailingSet = document.createElement("div");
  trailingSet.className = "giberne-set";
  trailingSet.setAttribute("aria-hidden", "true");
  trailingSet.append(...GIBERNE_BOOKS.map((book) => createGiberneBookLink(book, true)));

  giberneTrack.replaceChildren(leadingSet, primarySet, trailingSet);
  return primarySet;
}

function startGiberneCarousel(primarySet) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let pausedByUser = false;
  let pausedByInteraction = false;
  let lastFrameTime = null;
  let autoScrollPosition = primarySet.offsetLeft;
  let filtered = false;
  let resumeTimeoutId;

  giberneCarousel.scrollLeft = autoScrollPosition;

  function updateToggle() {
    giberneToggle.setAttribute("aria-pressed", String(pausedByUser));
    giberneToggle.querySelector(".giberne-toggle-label").textContent = pausedByUser
      ? "Relancer le défilement"
      : "Mettre en pause";
  }

  function pauseForInteraction() {
    pausedByInteraction = true;
    window.clearTimeout(resumeTimeoutId);
  }

  function resumeAfterInteraction(delay = 0) {
    window.clearTimeout(resumeTimeoutId);
    resumeTimeoutId = window.setTimeout(() => {
      if (!giberneCarousel.matches(":hover") && !giberneCarousel.contains(document.activeElement)) {
        pausedByInteraction = false;
      }
    }, delay);
  }

  function animate(timestamp) {
    if (lastFrameTime === null) {
      lastFrameTime = timestamp;
    }

    if (!filtered && !pausedByUser && !pausedByInteraction && !reducedMotion.matches && !document.hidden) {
      const elapsed = Math.min(timestamp - lastFrameTime, 50);
      autoScrollPosition += elapsed * 0.026;

      const loopWidth = primarySet.offsetWidth;
      autoScrollPosition = getLoopedScrollPosition(autoScrollPosition, loopWidth);

      giberneCarousel.scrollLeft = autoScrollPosition;
    } else {
      autoScrollPosition = giberneCarousel.scrollLeft;
    }

    lastFrameTime = timestamp;
    window.requestAnimationFrame(animate);
  }

  giberneToggle.addEventListener("click", () => {
    pausedByUser = !pausedByUser;
    updateToggle();
  });
  giberneCarousel.addEventListener("mouseenter", pauseForInteraction);
  giberneCarousel.addEventListener("mouseleave", () => resumeAfterInteraction());
  giberneCarousel.addEventListener("focusin", pauseForInteraction);
  giberneCarousel.addEventListener("focusout", () => resumeAfterInteraction());
  giberneCarousel.addEventListener("pointerdown", pauseForInteraction);
  giberneCarousel.addEventListener("pointerup", () => resumeAfterInteraction(1800));
  giberneCarousel.addEventListener("pointercancel", () => resumeAfterInteraction(1800));
  giberneCarousel.addEventListener("scroll", () => {
    if (filtered) {
      return;
    }

    const currentPosition = giberneCarousel.scrollLeft;
    const loopedPosition = getLoopedScrollPosition(currentPosition, primarySet.offsetWidth);

    if (loopedPosition !== currentPosition) {
      giberneCarousel.scrollLeft = loopedPosition;
      autoScrollPosition = loopedPosition;
    }
  });

  updateToggle();
  window.requestAnimationFrame(animate);

  return {
    setFiltered(nextFiltered) {
      filtered = nextFiltered;
      autoScrollPosition = filtered ? 0 : primarySet.offsetLeft;
      giberneCarousel.scrollLeft = autoScrollPosition;
    },
  };
}

function getFilteredGiberneBooks(query = state.query) {
  return GIBERNE_BOOKS.filter((book) =>
    matchesSearchQuery([book.title, book.author, book.keywords], query),
  );
}

function updateGiberneSearch() {
  const matches = getFilteredGiberneBooks();
  const matchingIds = new Set(matches.map((book) => String(book.id)));
  const hasQuery = state.query.trim().length > 0;

  for (const set of giberneTrack.querySelectorAll(".giberne-set")) {
    const isDuplicateSet = set.hasAttribute("aria-hidden");
    set.hidden = hasQuery && isDuplicateSet;

    for (const link of set.querySelectorAll(".giberne-book")) {
      link.hidden = !matchingIds.has(link.dataset.giberneBookId);
    }
  }

  giberneCarousel.hidden = matches.length === 0;
  giberneEmpty.hidden = matches.length > 0;
  giberneToggle.hidden = hasQuery;
  giberneCarouselController.setFiltered(hasQuery);
  return matches.length;
}

function getBooks() {
  return dedupeBookLinks(getAmazonLinks(state.data));
}

function getAuthorFacets(books) {
  const counts = new Map();
  for (const book of books) {
    if (!book.author) {
      continue;
    }
    counts.set(book.author, (counts.get(book.author) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([author, count]) => ({ key: author, label: author, count }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));
}

function getVideoFacets() {
  const { field, dir } = state.videoSort;
  const sign = dir === "asc" ? 1 : -1;

  return [...state.videos.values()].sort((a, b) => {
    if (field === "alpha") {
      return sign * a.label.localeCompare(b.label, "fr");
    }
    // "asc" (increasing date) = oldest first = higher order first.
    return sign * (b.order - a.order);
  });
}

function updateStats(data) {
  const amazonLinks = dedupeBookLinks(getAmazonLinks(data));

  document.querySelector("#updatedAt").textContent = formatDate.format(new Date(data.generatedAt));
  document.querySelector("#amazonCount").textContent = amazonLinks.length;
  document.querySelector("#videoCount").textContent = state.videos.size;
}

function getFilteredLinks() {
  if (state.mode === "videos") {
    return state.videos.get(state.selectedVideo).books;
  }
  if (state.mode === "authors") {
    return getBooks().filter((book) => book.author === state.selectedAuthor);
  }
  return filterCatalogBooks(state.data, state.query);
}

function makeInfo(text) {
  const info = document.createElement("div");
  info.className = "empty-state";
  info.textContent = text;
  return info;
}

function describeResults(count) {
  const plural = count > 1 ? "s" : "";
  if (state.mode === "authors" && state.selectedAuthor) {
    return `${count} livre${plural} de ${state.selectedAuthor}`;
  }
  return `${count} livre${plural} dans cette vidéo`;
}

function render() {
  document.querySelector(".giberne-showcase").hidden = state.mode !== "all";
  if (state.mode !== "all") {
    giberneCarouselController.setFiltered(true);
  }
  renderFacets();
  renderBooks();
}

function renderFacets() {
  // The sort bar only applies to the video list.
  facetSort.hidden = state.mode !== "videos";
  if (state.mode === "videos") {
    updateSortControl();
  }

  if (state.mode === "all") {
    facetList.hidden = true;
    facetList.replaceChildren();
    return;
  }

  const items = state.mode === "authors" ? getAuthorFacets(getBooks()) : getVideoFacets();
  const facets = items.filter((facet) => matchesSearchQuery([facet.label], state.query));
  const selection = state.mode === "authors" ? "selectedAuthor" : "selectedVideo";
  if (!facets.some((facet) => facet.key === state[selection])) {
    state[selection] = null;
  }

  facetList.hidden = false;
  facetList.replaceChildren();

  if (facets.length === 0) {
    const empty = document.createElement("p");
    empty.className = "facet-empty";
    empty.textContent = "Aucun résultat pour cette recherche.";
    facetList.append(empty);
    return;
  }

  const selectedKey = state.mode === "authors" ? state.selectedAuthor : state.selectedVideo;

  for (const facet of facets) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "facet-chip";
    chip.dataset.facetKey = facet.key;
    const active = facet.key === selectedKey;
    setPressed(chip, active);

    const label = document.createElement("span");
    label.className = "facet-label";
    label.textContent = facet.label;

    const count = document.createElement("span");
    count.className = "facet-count";
    count.textContent = facet.count;

    chip.append(label, count);
    facetList.append(chip);
  }
}

function renderBooks() {
  bookGrid.removeAttribute("aria-busy");
  bookGrid.replaceChildren();

  if (state.mode !== "all" && !facetList.querySelector(".facet-chip")) {
    resultCount.textContent = "Aucun résultat.";
    return;
  }

  if (state.mode === "authors" && !state.selectedAuthor) {
    resultCount.textContent = "Choisissez un auteur pour afficher ses livres.";
    bookGrid.append(makeInfo("Sélectionnez un auteur dans la liste ci-dessus pour voir ses livres."));
    return;
  }
  if (state.mode === "videos" && !state.selectedVideo) {
    resultCount.textContent = "Choisissez une vidéo pour afficher ses livres.";
    bookGrid.append(makeInfo("Sélectionnez une vidéo dans la liste ci-dessus pour voir ses livres."));
    return;
  }

  const links = getFilteredLinks();
  if (state.mode === "all") {
    const giberneMatchCount = updateGiberneSearch();
    const totalMatchCount = links.length + giberneMatchCount;
    resultCount.textContent = state.query.trim()
      ? `${links.length} référence${links.length !== 1 ? "s" : ""} Amazon et ${giberneMatchCount} livre${giberneMatchCount !== 1 ? "s" : ""} La Giberne ${totalMatchCount === 1 ? "correspond" : "correspondent"} à votre recherche.`
      : `Plus de ${links.length} lien${links.length > 1 ? "s" : ""} Amazon disponible${links.length > 1 ? "s" : ""} !`;
  } else {
    resultCount.textContent = describeResults(links.length);
  }

  if (links.length === 0) {
    bookGrid.append(
      makeInfo("Aucun livre ne correspond à cette recherche. Essayez un autre titre ou auteur."),
    );
    return;
  }

  links.forEach((link, index) => {
    const card = template.content.firstElementChild.cloneNode(true);
    const title = card.querySelector("h3");
    const author = card.querySelector(".book-author");
    const amazonLink = card.querySelector(".amazon-link");
    const sourceLink = card.querySelector(".source-link");
    const sourceTitle = card.querySelector(".source-link strong");

    card.style.animationDelay = `${Math.min(index, 10) * 35}ms`;
    title.textContent = link.label;
    author.textContent = link.author ? link.author : "";
    author.hidden = !link.author;
    amazonLink.href = link.url;
    amazonLink.dataset.trackDestinationType = "amazon";
    amazonLink.dataset.trackDestination = "amazon";
    amazonLink.dataset.trackSurface = "book_card";
    amazonLink.dataset.trackItemId = slugify(`${link.label}-${link.url}`);
    amazonLink.dataset.trackItemTitle = link.label;
    sourceLink.href = link.videoUrl;
    sourceTitle.textContent = link.videoTitle;
    bookGrid.append(card);
  });
}

function renderSkeletons() {
  bookGrid.setAttribute("aria-busy", "true");
  resultCount.textContent = "Chargement du catalogue...";
  bookGrid.replaceChildren(
    ...Array.from({ length: skeletonCardCount }, () => {
      const card = document.createElement("article");
      card.className = "book-card book-card-skeleton";
      card.setAttribute("aria-hidden", "true");
      card.innerHTML = `
        <div class="book-spine"></div>
        <div class="book-body">
          <span class="skeleton-line skeleton-kicker"></span>
          <span class="skeleton-line skeleton-title"></span>
          <span class="skeleton-line skeleton-title skeleton-title-short"></span>
          <span class="skeleton-line skeleton-author"></span>
          <span class="skeleton-pill"></span>
        </div>
        <div class="source-link skeleton-source">
          <span class="skeleton-line skeleton-source-label"></span>
          <span class="skeleton-line skeleton-source-title"></span>
        </div>
      `;
      return card;
    }),
  );
}

const applySearchQuery = debounce((query) => {
  if (state.query === query) return;
  state.query = query;
  facetList.scrollTop = 0;

  if (state.data) {
    render();
  } else {
    updateGiberneSearch();
  }
}, searchDebounceMs);

searchInput.addEventListener("input", (event) => {
  const nextQuery = event.target.value;

  if (!state.searchTracked && nextQuery.length > 0) {
    state.searchTracked = true;
    track("search used", {
      surface: "catalogue",
    });
  }

  applySearchQuery(nextQuery);
});

function setPressed(button, active) {
  button.classList.toggle("is-active", active);
  button.setAttribute("aria-pressed", String(active));
}

function updateModeButtons() {
  for (const button of browseModes.querySelectorAll(".browse-mode")) {
    const active = button.dataset.mode === state.mode;
    setPressed(button, active);
  }
}

function updateSearchPlaceholder() {
  searchInput.placeholder =
    state.mode === "authors"
      ? "Rechercher un auteur..."
      : state.mode === "videos"
        ? "Rechercher une vidéo..."
        : "Ex : aventure, fantasy, Hugo…";
}

const sortDirLabels = {
  alpha: { asc: "A → Z", desc: "Z → A" },
  date: { asc: "Plus ancien", desc: "Plus récent" },
};

function updateSortControl() {
  const { field, dir } = state.videoSort;

  for (const button of facetSort.querySelectorAll(".sort-btn")) {
    const active = button.dataset.sortField === field;
    setPressed(button, active);
  }

  sortDir.textContent = sortDirLabels[field][dir];
  sortDir.dataset.dir = dir;
}

facetSort?.addEventListener("click", (event) => {
  const fieldButton = event.target.closest(".sort-btn");
  const dirButton = event.target.closest(".sort-dir");

  if (fieldButton && fieldButton.dataset.sortField !== state.videoSort.field) {
    state.videoSort.field = fieldButton.dataset.sortField;
  } else if (dirButton) {
    state.videoSort.dir = state.videoSort.dir === "asc" ? "desc" : "asc";
  } else {
    return;
  }

  track("catalogue video sort changed", { ...state.videoSort });
  render();
});

browseModes?.addEventListener("click", (event) => {
  const button = event.target.closest(".browse-mode");
  if (!button || button.dataset.mode === state.mode) {
    return;
  }

  state.mode = button.dataset.mode;
  state.query = searchInput.value;
  facetList.scrollTop = 0;
  updateModeButtons();
  updateSearchPlaceholder();
  refreshSearchDock(); // undock when leaving "Tout"; allow docking again on return
  track("catalogue browse mode changed", { mode: state.mode });

  if (state.data) {
    render();
  }
});

facetList?.addEventListener("click", (event) => {
  const chip = event.target.closest(".facet-chip");
  if (!chip) {
    return;
  }

  const key = chip.dataset.facetKey;
  if (state.mode === "authors") {
    // Toggle: clicking the active author clears the selection.
    state.selectedAuthor = state.selectedAuthor === key ? null : key;
    track("catalogue author selected", { author: state.selectedAuthor || undefined });
  } else if (state.mode === "videos") {
    state.selectedVideo = state.selectedVideo === key ? null : key;
    track("catalogue video selected", { video_url: state.selectedVideo || undefined });
  }

  // Keep the focused button and the list's scroll position intact.
  for (const item of facetList.querySelectorAll(".is-active")) {
    setPressed(item, false);
  }
  setPressed(chip, key === (state.mode === "authors" ? state.selectedAuthor : state.selectedVideo));
  renderBooks();
});

function setupSearchDock() {
  if (!searchBox || !searchControls || !toolbar) {
    return;
  }

  const dockMaxWidth = 880;
  const dockTop = 12;
  const durationMs = 380;
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let docked = false;
  // 0 = fully in the toolbar cell, 1 = fully docked at the top. The animation is
  // driven manually (rather than via a CSS transition) so each frame can read the
  // live in-flow cell position — that way the box tracks the cell even while the
  // user keeps scrolling during the transition, and lands on it with no snap.
  let progress = 0;
  let rafId = null;
  let animFrom = 0;
  let animTo = 0;
  let animStart = 0;
  // Vertical distance from the search box's top to the input's top in normal
  // flow (the "Recherche" label height + gap). While docked the label is hidden,
  // so we anchor the animation to the input's position — otherwise the label
  // reappearing on undock would shove the input down and cause a snap.
  let labelOffset = 0;

  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

  const getDockTarget = () => {
    const width = Math.min(dockMaxWidth, window.innerWidth * 0.92);
    return { width, left: (window.innerWidth - width) / 2, top: dockTop };
  };

  // Geometry at a given progress: interpolate between the live in-flow cell (0)
  // and the docked target (1). Both are read fresh so scrolling/resizing is
  // tracked continuously.
  const geometryAt = (p) => {
    const cell = searchControls.getBoundingClientRect();
    const target = getDockTarget();
    // In-flow endpoint is the input's top (cell top + label offset), since the
    // label is hidden while docked and reclaims that space on undock.
    const originTop = cell.top + labelOffset;
    return {
      left: cell.left + (target.left - cell.left) * p,
      top: originTop + (target.top - originTop) * p,
      width: cell.width + (target.width - cell.width) * p,
    };
  };

  const applyGeometry = (p) => {
    const { left, top, width } = geometryAt(p);
    searchBox.style.width = `${width}px`;
    searchBox.style.transform = `translate(${left}px, ${top}px)`;
  };

  const finishUndock = () => {
    // Guard against a re-dock that happened mid-transition.
    if (docked) {
      return;
    }
    const hadFocus = document.activeElement === searchInput;
    // Move back into the toolbar cell (still fixed, so no visual jump), then drop
    // the fixed positioning so it resumes normal flow exactly in place.
    searchControls.appendChild(searchBox);
    searchBox.classList.remove("is-docked");
    searchBox.style.transform = "";
    searchBox.style.width = "";
    searchControls.style.minHeight = "";
    if (hadFocus) {
      searchInput.focus({ preventScroll: true });
    }
  };

  const frame = (now) => {
    const linear = durationMs <= 0 ? 1 : Math.min((now - animStart) / durationMs, 1);
    progress = animFrom + (animTo - animFrom) * easeOutCubic(linear);
    applyGeometry(progress);

    if (linear < 1) {
      rafId = window.requestAnimationFrame(frame);
      return;
    }

    rafId = null;
    progress = animTo;
    if (animTo === 0) {
      finishUndock();
    }
  };

  const animateTo = (target) => {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }

    if (prefersReducedMotion) {
      progress = target;
      applyGeometry(progress);
      if (target === 0) {
        finishUndock();
      }
      return;
    }

    animFrom = progress;
    animTo = target;
    animStart = performance.now();
    rafId = window.requestAnimationFrame(frame);
  };

  const dock = () => {
    if (docked) {
      return;
    }
    docked = true;
    // Reverse an unfinished undock without measuring the floating input.
    if (searchBox.classList.contains("is-docked")) {
      animateTo(1);
      return;
    }

    // Freeze the toolbar cell height so the layout below does not jump when the
    // search box leaves the normal flow.
    const rect = searchBox.getBoundingClientRect();
    const hadFocus = document.activeElement === searchInput;
    // Measure the label offset now, while the label is still laid out.
    labelOffset = searchInput.getBoundingClientRect().top - rect.top;
    searchControls.style.minHeight = `${rect.height}px`;

    // The .toolbar has an animation that leaves a non-none transform, which would
    // make it the containing block for our fixed box (positioning it relative to
    // the scrolled-away toolbar instead of the viewport). Reparent to <body> so
    // fixed positioning is genuinely viewport-relative.
    document.body.appendChild(searchBox);
    if (hadFocus) {
      searchInput.focus({ preventScroll: true });
    }

    searchBox.classList.add("is-docked");
    applyGeometry(progress); // start exactly where the box currently sits
    animateTo(1);
  };

  const undock = () => {
    if (!docked) {
      return;
    }
    docked = false;
    animateTo(0);
  };

  // Keep the docked pill centered/sized correctly across viewport resizes while
  // it is docked and idle (during an animation the rAF loop already tracks it).
  window.addEventListener("resize", () => {
    if (docked && rafId === null) {
      applyGeometry(progress);
    }
  });

  // Dock once the catalogue toolbar has scrolled up out of view; undock when it
  // scrolls back in. The sticky bar is only used in "Tout" mode — the browse
  // modes search the facet list instead, so a floating search bar is not needed.
  refreshSearchDock = () => {
    if (state.mode === "all" && toolbar.getBoundingClientRect().bottom < 0) {
      dock();
    } else {
      undock();
    }
  };

  // A single jump can skip the toolbar entirely without an intersection event.
  window.addEventListener("scroll", refreshSearchDock, { passive: true });
  window.addEventListener("resize", refreshSearchDock);
  refreshSearchDock();
}

document.addEventListener("click", (event) => {
  const link = event.target.closest("[data-track-destination-type]");

  if (!link) {
    return;
  }

  trackExternalNavigation({
    destination_type: link.dataset.trackDestinationType,
    destination: link.dataset.trackDestination,
    surface: link.dataset.trackSurface,
    item_id: link.dataset.trackItemId,
    item_title: link.dataset.trackItemTitle,
  });
});

function setupBackToTop() {
  const backToTop = document.querySelector("#backToTop");
  if (!backToTop) {
    return;
  }

  const showThreshold = 600;
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let ticking = false;

  const updateVisibility = () => {
    const visible = window.scrollY > showThreshold;
    backToTop.inert = !visible;
    backToTop.classList.toggle("is-visible", visible);
    ticking = false;
  };

  window.addEventListener(
    "scroll",
    () => {
      if (!ticking) {
        window.requestAnimationFrame(updateVisibility);
        ticking = true;
      }
    },
    { passive: true },
  );

  backToTop.addEventListener("click", (event) => {
    event.preventDefault();
    document.querySelector(".brand")?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: prefersReducedMotion.matches ? "instant" : "smooth" });
    track("back to top used", { surface: "catalogue" });
  });

  updateVisibility();
}

async function boot() {
  try {
    track("landing page viewed", {
      page: "home",
    });
    renderSkeletons();

    const response = await fetch(dataUrl);
    if (!response.ok) {
      throw new Error(`Impossible de charger ${dataUrl}`);
    }

    state.data = await response.json();
    state.videos = groupBooksByVideo(state.data);
    updateStats(state.data);
    render();
  } catch (error) {
    bookGrid.innerHTML = `<div class="empty-state">Le catalogue n'a pas pu être chargé. Lancez <code>npm run update-data</code>, puis servez le site avec <code>npm start</code>.</div>`;
    console.error(error);
  }
}

const giberneCarouselController = startGiberneCarousel(renderGiberneCarousel());
setupBackToTop();
setupSearchDock();
boot();
