const byId = id => document.getElementById(id);
const icons = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  moon: '<path d="M20 15a8 8 0 0 1-11-11 8.5 8.5 0 1 0 11 11Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  save: '<path d="M6 4h12v16l-6-4-6 4Z"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  prev: '<path d="m14 6-6 6 6 6"/>',
  next: '<path d="m10 6 6 6-6 6"/>',
  zoom: '<circle cx="10" cy="10" r="6"/><path d="M7 10h6m-3-3v6m5 2 5 5"/>',
};
function icon(name) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + icons[name] + '</svg>';
}
function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function link(href, className, text) {
  const element = make('a', className, text);
  element.href = href;
  return element;
}
function readLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
function writeLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage may be disabled. */ }
}
const theme = byId('theme');
function setTheme(value) {
  document.documentElement.dataset.theme = value;
  theme.innerHTML = icon(value === 'dark' ? 'sun' : 'moon');
  theme.setAttribute('aria-label', value === 'dark' ? 'Use light theme' : 'Use dark theme');
}
setTheme(readLocal('still-theme', 'light'));
theme.onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(next);
  writeLocal('still-theme', next);
};

byId('search-icon').innerHTML = icon('search');
for (const [id, name] of [['close', 'close'], ['previous', 'prev'], ['next', 'next'], ['zoom', 'zoom']]) {
  byId(id).innerHTML = icon(name);
}

const gallery = byId('gallery');
const viewer = byId('viewer');
const search = byId('search');
const device = byId('device');
const motionButton = byId('pair-motion');
const sort = byId('sort');
const more = byId('more');
const preloadDistance = 360;
const slug = value => value.toLowerCase().replace(/ & /g, '-and-').replace(/ /g, '-');
const imageUrl = item => '/originals/' + item.filename;
const posterUrl = item => '/posters/' + item.poster;
const wallpaperUrl = item => '/wallpaper/' + item.id;
const saved = new Set(readLocal('still-saved', []));
const categoryOrder = ['Anime & Manga', 'Automotive', 'Cinema & Comics', 'Motorsport', 'Typography', 'Nature', 'Abstract', 'Gaming', 'Architecture', 'Sports & Adventure', 'Illustration', 'Lifestyle'];
const query = new URLSearchParams(location.search);
search.value = query.get('q') || '';
sort.value = query.get('sort') || 'curated';
const getDevice = params => {
  if (params.get('device') === 'desktop' || params.get('orientation') === 'Landscape') return 'desktop';
  if (params.get('device') === 'square' || params.get('orientation') === 'Square') return 'square';
  return 'phone';
};
let currentDevice = getDevice(query);
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const pairPreviewInterval = 6000;
let autoplayPaused = readLocal('still-carousel-paused', false);
let active = null;
let visible = [];
let lastLink = null;
let galleryLocation = location.pathname.startsWith('/wallpaper/') ? '/' : location.pathname + location.search;
let openedFromGallery = false;
let renderedRoute = '';

const library = await fetch('/api/library').then(response => {
  if (!response.ok) throw new Error('Library could not load');
  return response.json();
}).catch(() => {
  byId('empty').hidden = false;
  byId('empty').textContent = 'The archive could not load. Refresh to try again.';
});

if (library) start(library);

function start({ wallpapers, collections, screenPairs = [], archiveUrl }) {
  if (URL.canParse(archiveUrl)) {
    const url = new URL(archiveUrl);
    if (url.protocol === 'https:') {
      const archive = byId('archive');
      archive.href = url.href;
      archive.hidden = false;
    }
  }
  const originals = new Map(wallpapers.map(item => [item.id, item]));
  const pairs = new Map(screenPairs.flatMap(pair => [[pair.lock, pair], [pair.home, pair]]));
  const activeCarousels = new Map();
  const stage = byId('stage');
  const pairControls = byId('viewer-pair');
  const pairViews = [...pairControls.querySelectorAll('[data-pair-view]')];
  const pairPlayback = byId('pair-playback');
  const pairPreviews = byId('pair-previews');
  const zoomButton = byId('zoom');
  let viewedPair;
  let comparePair = false;
  let playPair = false;
  let nextPairAt = 0;
  let galleryItems = [];
  let makeGalleryCard;
  let columnSpan;
  let fillFrame;
  const watcher = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const state = activeCarousels.get(entry.target);
      if (state) {
        state.inView = entry.isIntersecting;
        state.nextAt = performance.now() + state.interval;
      }
    }
  }, { threshold: 0.55 });
  const moreObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) queueGalleryFill();
  }, { rootMargin: `0px 0px ${preloadDistance}px 0px` });
  moreObserver.observe(more);
  window.addEventListener('resize', queueGalleryFill);
  if (wallpapers.some(item => item.orientation === 'Square')) {
    const square = make('button', '', 'Square');
    square.type = 'button';
    square.dataset.device = 'square';
    device.append(square);
  }
  const presentCategories = new Set(wallpapers.map(item => item.category));
  const categories = [
    ...categoryOrder.filter(category => presentCategories.delete(category)),
    ...[...presentCategories].sort(),
  ];
  const resultsText = count => count + (count === 1 ? ' wallpaper' : ' wallpapers');
  const deviceOrientation = { phone: 'Portrait', desktop: 'Landscape', square: 'Square' };
  const categoriesByDevice = new Map();
  for (const item of wallpapers) {
    const list = categoriesByDevice.get(item.orientation) ?? new Set();
    list.add(item.category);
    categoriesByDevice.set(item.orientation, list);
  }
  const deviceQuery = () => currentDevice === 'phone' ? '' : '?device=' + currentDevice;
  const isCurrentDevice = item => item.orientation === deviceOrientation[currentDevice];

  function syncMotionControl() {
    motionButton.hidden = !activeCarousels.size || motionPreference.matches;
    motionButton.textContent = autoplayPaused ? 'Play carousels' : 'Pause carousels';
  }

  motionPreference.addEventListener('change', () => {
    syncMotionControl();
    if (motionPreference.matches && playPair) {
      playPair = false;
      syncPairPreview();
    }
  });
  motionButton.onclick = () => {
    autoplayPaused = !autoplayPaused;
    writeLocal('still-carousel-paused', autoplayPaused);
    for (const state of activeCarousels.values()) {
      state.nextAt = performance.now() + state.interval;
      if (!autoplayPaused) state.manuallySelected = false;
    }
    syncMotionControl();
  };
  window.setInterval(() => {
    if (document.hidden) return;
    const time = performance.now();
    if (viewer.open) {
      if (playPair && time >= nextPairAt && !viewer.querySelector('.details :is(a, button):hover, .details:focus-within')) {
        const version = active.id === viewedPair.lock ? 'home' : 'lock';
        if (pairPreviews.querySelector('[data-version="' + version + '"] img').naturalWidth) {
          openWallpaper(originals.get(viewedPair[version]));
        }
      }
      return;
    }
    if (autoplayPaused || motionPreference.matches) return;
    for (const [card, state] of activeCarousels) {
      if (!state.inView || state.manuallySelected || card.matches(':hover, :focus-within') || state.nextAt > time) continue;
      state.select(1 - state.current, 'smooth');
      state.nextAt = time + state.interval;
    }
  }, 350);

  function groupCards(items) {
    const seen = new Set();
    const matchingIds = new Set(items.map(item => item.id));
    const cards = [];
    for (const item of items) {
      const pair = pairs.get(item.id);
      if (!pair) {
        cards.push({ item });
      } else if (!seen.has(pair.id)) {
        seen.add(pair.id);
        const bothMatch = matchingIds.has(pair.lock) && matchingIds.has(pair.home);
        cards.push({ pair, item: bothMatch ? originals.get(pair.lock) : item });
      }
    }
    return cards;
  }

  function appendGalleryRow() {
    const columns = getComputedStyle(gallery).gridTemplateColumns.split(' ').length;
    const first = gallery.childElementCount;
    const end = Math.min(first + Math.max(1, Math.floor(columns / columnSpan)), galleryItems.length);
    const row = document.createDocumentFragment();
    for (let index = first; index < end; index++) {
      const element = makeGalleryCard(galleryItems[index], index);
      row.append(element);
      if (activeCarousels.has(element)) watcher.observe(element);
    }
    gallery.append(row);
    more.hidden = end === galleryItems.length;
    syncMotionControl();
    return gallery.children[first];
  }

  function queueGalleryFill() {
    if (fillFrame !== undefined) return;
    fillFrame = requestAnimationFrame(() => {
      fillFrame = undefined;
      // Check again after inserting each row, since card heights vary by layout.
      while (!more.hidden && more.getBoundingClientRect().top <= window.innerHeight + preloadDistance) {
        appendGalleryRow();
      }
    });
  }

  function render() {
    watcher.disconnect();
    activeCarousels.clear();
    const [section, id] = (location.pathname.startsWith('/wallpaper/') ? galleryLocation : location.pathname).split('?')[0].split('/').slice(1);
    const selected = section === 'category' ? categories.find(value => slug(value) === id) : undefined;
    const collection = section === 'collection' ? collections.find(value => value.id === id) : undefined;
    const collectionIndex = section === 'collections';
    const savedPage = section === 'saved';
    const nav = collectionIndex || collection ? 'collections' : savedPage ? 'saved' : 'discover';
    document.querySelectorAll('nav a').forEach(anchor => {
      if (anchor.dataset.page === nav) anchor.setAttribute('aria-current', 'page');
      else anchor.removeAttribute('aria-current');
    });
    byId('heading').textContent = selected || collection?.title || ({ collections: 'Collections', saved: 'Saved' }[section] ?? 'Discover');
    byId('eyebrow').textContent = collection ? 'Collection' : 'The wallpaper archive';
    byId('controls').hidden = collectionIndex;
    for (const button of device.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.device === currentDevice));
    }
    const deviceCategories = categoriesByDevice.get(deviceOrientation[currentDevice]);
    const chips = [['All wallpapers', '/'], ...categories
      .filter(category => category === selected || deviceCategories?.has(category))
      .map(category => [category, '/category/' + slug(category)])];
    const selectedURL = selected ? '/category/' + slug(selected) : '/';
    byId('categories').replaceChildren(...chips.map(([caption, path]) => {
      const anchor = link(path + deviceQuery(), 'chip', caption);
      if (path === selectedURL && !collection && !savedPage) anchor.setAttribute('aria-current', 'page');
      return anchor;
    }));
    gallery.classList.toggle('collection-grid', collectionIndex);
    const terms = search.value.normalize('NFKD').toLowerCase().trim().split(/\s+/).filter(Boolean);
    const eligible = (collection ? collection.assets.map(value => originals.get(value)).filter(Boolean) : wallpapers)
      .filter(item => (!selected || selected === item.category) && isCurrentDevice(item));
    const matched = eligible.filter(item => {
      const pair = pairs.get(item.id);
      const version = pair && (pair.lock === item.id ? 'lock screen' : 'home screen');
      const haystack = [item.title, pair?.title, item.category, version, ...item.tags].join(' ').normalize('NFKD').toLowerCase();
      return (!savedPage || saved.has(item.id)) && terms.every(term => haystack.includes(term));
    });
    if (sort.value === 'size') matched.sort((a, b) => b.width * b.height - a.width * a.height);
    if (sort.value === 'latest') matched.sort((a, b) => b.index - a.index);
    const cards = groupCards(matched);
    visible = cards.flatMap(({ pair, item }) => pair ? [originals.get(pair.lock), originals.get(pair.home)] : [item]);
    const deviceCollections = collections.map(group => ({
      ...group, items: group.assets.map(id => originals.get(id)).filter(item => item && isCurrentDevice(item)),
    })).filter(group => group.items.length);
    galleryItems = collectionIndex ? deviceCollections : cards;
    makeGalleryCard = collectionIndex
      ? group => figure(group.items[0], '/collection/' + group.id + deviceQuery(), group.title, resultsText(group.items.length))
      : ({ item, pair }, index) => pair ? pairCard(pair, index, item.id) : card(item);
    columnSpan = !collectionIndex && currentDevice === 'desktop' ? 2 : 1;
    gallery.replaceChildren();
    syncMotionControl();
    more.hidden = galleryItems.length === 0;
    const pairCount = cards.filter(card => card.pair).length;
    const fileCount = cards.length + pairCount;
    byId('summary').textContent = collectionIndex ? deviceCollections.length + ' collections'
      : resultsText(fileCount) + (pairCount ? ' · ' + pairCount + (pairCount === 1 ? ' pair' : ' pairs') : '');
    byId('empty').hidden = collectionIndex ? deviceCollections.length > 0 : cards.length > 0;
    byId('empty').textContent = savedPage && saved.size === 0 ? 'Save wallpapers to find them here.' : 'No wallpapers match these filters.';
    renderedRoute = location.pathname + location.search;
    if (!more.hidden) appendGalleryRow();
    queueGalleryFill();
  }

  function artLink(item, target, title) {
    const art = link(target, 'image-link');
    art.setAttribute('aria-label', title);
    const image = make('img');
    image.alt = title;
    image.width = item.width;
    image.height = item.height;
    image.decoding = 'async';
    image.src = item.poster ? posterUrl(item) : imageUrl(item);
    art.append(image);
    return art;
  }

  function figure(item, target, title, subtitle) {
    const figure = make('figure', 'wall');
    if (item.orientation === 'Landscape') figure.classList.add('landscape');
    const caption = make('figcaption');
    caption.append(make('span', 'card-title', title), make('small', '', subtitle));
    figure.append(artLink(item, target, title), caption);
    return figure;
  }

  function card(item) {
    const figureElement = figure(item, wallpaperUrl(item), item.title, item.category);
    figureElement.append(saveButton(item));
    return figureElement;
  }

  function saveButton(item) {
    const button = make('button', 'icon-button card-save');
    button.type = 'button';
    button.innerHTML = icon('save');
    button.dataset.save = item.id;
    syncSave(button, item);
    button.onclick = () => toggleSave(item);
    return button;
  }

  function pairCard(pair, index, firstId) {
    const items = [originals.get(pair.lock), originals.get(pair.home)];
    const labels = ['Lock screen', 'Home screen'];
    const figure = make('figure', 'wall pair-card');
    figure.setAttribute('role', 'group');
    figure.setAttribute('aria-roledescription', 'carousel');
    figure.setAttribute('aria-label', pair.title);
    const track = make('div', 'pair-track');
    const slides = items.map((item, slideIndex) => {
      const slide = make('div', 'pair-slide');
      slide.append(artLink(item, wallpaperUrl(item), pair.title + ' — ' + labels[slideIndex]), saveButton(item));
      track.append(slide);
      return slide;
    });
    const caption = make('figcaption');
    const switches = make('div', 'pair-switch');
    switches.setAttribute('role', 'group');
    switches.setAttribute('aria-label', pair.title + ' version');
    const buttons = labels.map((label, slideIndex) => {
      const button = make('button', '', label);
      button.type = 'button';
      button.onclick = () => {
        state.manuallySelected = true;
        state.select(slideIndex, motionPreference.matches ? 'instant' : 'smooth');
      };
      switches.append(button);
      return button;
    });
    const interval = 5400 + (index % 4) * 700;
    const state = {
      current: 0, interval, nextAt: performance.now() + interval, inView: false, manuallySelected: false,
      select(slideIndex, behavior) {
        track.scrollTo({ left: slideIndex * track.clientWidth, behavior });
        reflect(slideIndex);
      },
    };
    function reflect(slideIndex) {
      state.current = slideIndex;
      figure.dataset.slide = String(slideIndex);
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === slideIndex)));
      slides.forEach((slide, i) => {
        slide.toggleAttribute('inert', i !== slideIndex);
      });
    }
    track.addEventListener('pointerdown', () => { state.manuallySelected = true; }, { passive: true });
    track.addEventListener('scrollend', () => {
      if (track.clientWidth) reflect(Math.round(track.scrollLeft / track.clientWidth));
    });
    caption.append(make('span', 'card-title', pair.title), switches);
    figure.append(track, caption);
    reflect(firstId === pair.home ? 1 : 0);
    if (state.current) requestAnimationFrame(() => state.select(1, 'instant'));
    activeCarousels.set(figure, state);
    return figure;
  }

  function syncSave(button, item) {
    const selected = saved.has(item.id);
    button.setAttribute('aria-pressed', String(selected));
    button.setAttribute('aria-label', (selected ? 'Remove from saved: ' : 'Save: ') + item.title);
    if (button.id === 'save') button.textContent = selected ? 'Saved' : 'Save';
  }

  function toggleSave(item) {
    if (saved.has(item.id)) saved.delete(item.id);
    else saved.add(item.id);
    writeLocal('still-saved', [...saved]);
    if (!viewer.open && location.pathname === '/saved') {
      render();
      (gallery.querySelector('button') || byId('search')).focus();
    } else {
      gallery.querySelectorAll('[data-save]').forEach(button => {
        if (button.dataset.save === item.id) syncSave(button, item);
      });
    }
    if (active?.id === item.id) syncSave(byId('save'), item);
  }

  function findNeighbors(item) {
    const context = visible.some(entry => entry.id === item.id) ? visible : wallpapers;
    const index = context.indexOf(item);
    return [context[index - 1], context[index + 1]];
  }

  function pairPreview(pair, version, label) {
    const item = originals.get(pair[version]);
    const preview = make('figure', 'pair-preview');
    preview.dataset.version = version;
    const image = make('img');
    image.alt = pair.title + ' — ' + label;
    image.width = item.width;
    image.height = item.height;
    image.decoding = 'async';
    const caption = make('figcaption');
    caption.append(link('/download/' + item.filename, '', 'Download ' + label.toLowerCase() + ' ↓'));
    preview.append(image, caption);
    return preview;
  }

  function syncPairPreview() {
    pairControls.hidden = !viewedPair;
    pairPreviews.hidden = !viewedPair;
    byId('download').hidden = comparePair;
    zoomButton.hidden = comparePair || Boolean(active?.poster);
    if (!viewedPair) return;

    const version = active.id === viewedPair.lock ? 'lock' : 'home';
    pairViews.forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.pairView === (comparePair ? 'compare' : version)));
    });
    pairPlayback.textContent = playPair ? 'Pause' : 'Play';
    pairPlayback.setAttribute('aria-label', playPair ? 'Pause auto-switching' : 'Play auto-switching');
    pairPreviews.classList.toggle('comparison', comparePair);
    for (const preview of pairPreviews.children) {
      preview.hidden = !comparePair && preview.dataset.version !== version;
      preview.querySelector('figcaption').hidden = !comparePair;
      const image = preview.querySelector('img');
      // Keep the same two images mounted across switches to reuse the loaded originals.
      if ((!preview.hidden || playPair) && !image.hasAttribute('src')) {
        image.src = imageUrl(originals.get(viewedPair[preview.dataset.version]));
      }
    }
    nextPairAt = performance.now() + pairPreviewInterval;
  }

  function setZoom(zoom) {
    stage.classList.toggle('actual', zoom);
    zoomButton.setAttribute('aria-pressed', String(zoom));
    zoomButton.setAttribute('aria-label', zoom ? 'Fit wallpaper to screen' : 'View at actual size');
  }

  function show(item) {
    if (!item) return;
    const wasOpen = viewer.open;
    const pair = pairs.get(item.id);
    const samePair = Boolean(pair && pair === viewedPair);
    active = item;
    if (!wasOpen) viewer.showModal();
    if (!samePair) {
      viewer.scrollTop = 0;
      viewedPair = pair;
      comparePair = false;
      playPair = Boolean(pair) && !autoplayPaused && !motionPreference.matches;
      pairPreviews.replaceChildren(...(pair ? [
        pairPreview(pair, 'lock', 'Lock screen'),
        pairPreview(pair, 'home', 'Home screen'),
      ] : []));
    }
    setZoom(false);
    const image = byId('original');
    const motion = byId('motion-original');
    image.hidden = Boolean(pair || item.poster);
    motion.hidden = !item.poster;
    if (image.hidden) image.removeAttribute('src');
    if (item.poster) {
      motion.setAttribute('aria-label', item.title);
      motion.poster = posterUrl(item);
      motion.src = imageUrl(item);
    } else {
      clearMotion();
      if (!pair) {
        image.alt = item.title;
        image.src = imageUrl(item);
      }
    }
    document.title = item.title + ' — Still';
    byId('wall-title').textContent = item.title;
    byId('wall-category').textContent = item.category;
    byId('specs').textContent = item.width + ' × ' + item.height + ' · ' + item.format + ' · ' +
      (item.bytes >= 1048576 ? (item.bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(item.bytes / 1024) + ' KB');
    byId('tags').replaceChildren(...item.tags.map(tag => make('span', '', tag)));
    byId('download').href = '/download/' + item.filename;
    const source = byId('source');
    source.href = item.source;
    source.textContent = item.credit ? 'View original by ' + item.credit + ' ↗' : 'View source on Threads ↗';
    byId('share').textContent = 'Copy link';
    syncSave(byId('save'), item);
    syncPairPreview();
    const [previous, next] = findNeighbors(item);
    byId('previous').disabled = !previous;
    byId('next').disabled = !next;
    byId('related').replaceChildren(...wallpapers.filter(other => other !== item && other.category === item.category)
      .slice(0, 3).map(other => link(wallpaperUrl(other), '', other.title + ' ↗')));
    if (!wasOpen) byId('close').focus();
  }

  function clearMotion() {
    const motion = byId('motion-original');
    if (!motion.hasAttribute('src')) return;
    motion.pause();
    motion.removeAttribute('src');
    motion.removeAttribute('poster');
    motion.load();
  }

  function closeViewer() {
    if (openedFromGallery) {
      history.back();
    } else {
      history.replaceState({}, '', galleryLocation);
      navigate();
    }
  }

  function navigate() {
    const [section, id] = location.pathname.split('/').slice(1);
    if (section === 'wallpaper' && originals.has(id)) {
      show(originals.get(id));
      return;
    }
    const hadViewer = viewer.open;
    if (hadViewer) {
      viewer.close();
      active = null;
      viewedPair = undefined;
      playPair = false;
      pairPreviews.replaceChildren();
      byId('original').removeAttribute('src');
      clearMotion();
      if (lastLink?.isConnected) lastLink.focus({ preventScroll: true });
    }
    document.title = 'Still — Wallpaper archive';
    if (renderedRoute !== location.pathname + location.search) {
      const params = new URLSearchParams(location.search);
      search.value = params.get('q') || '';
      currentDevice = getDevice(params);
      sort.value = params.get('sort') || 'curated';
      render();
    } else if (hadViewer && section === 'saved') {
      render();
    }
  }

  function openWallpaper(item, opener) {
    if (viewer.open) {
      history.replaceState(history.state, '', wallpaperUrl(item));
    } else {
      lastLink = opener;
      galleryLocation = location.pathname + location.search;
      openedFromGallery = true;
      history.pushState({ galleryLocation }, '', wallpaperUrl(item));
    }
    show(item);
  }

  function applyFilters() {
    const params = new URLSearchParams();
    if (search.value.trim()) params.set('q', search.value.trim());
    if (currentDevice !== 'phone') params.set('device', currentDevice);
    if (sort.value !== 'curated') params.set('sort', sort.value);
    history.replaceState({}, '', location.pathname + (params.size ? '?' + params : ''));
    render();
  }
  search.addEventListener('input', applyFilters);
  device.addEventListener('click', event => {
    const button = event.target.closest('button[data-device]');
    if (!button || button.dataset.device === currentDevice) return;
    currentDevice = button.dataset.device;
    applyFilters();
  });
  sort.addEventListener('change', applyFilters);
  more.onclick = () => {
    appendGalleryRow()?.querySelector('a')?.focus({ preventScroll: true });
    queueGalleryFill();
  };

  window.addEventListener('popstate', () => {
    openedFromGallery = Boolean(history.state?.galleryLocation);
    if (openedFromGallery) galleryLocation = history.state.galleryLocation;
    navigate();
  });
  document.addEventListener('click', event => {
    const anchor = event.target.closest('a');
    if (!anchor || anchor.origin !== location.origin || anchor.target || event.defaultPrevented ||
        event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const [, section, id] = anchor.pathname.split('/');
    if (section === 'wallpaper' && originals.has(id)) {
      event.preventDefault();
      openWallpaper(originals.get(id), anchor);
    } else if (['', 'category', 'collections', 'collection', 'saved'].includes(section) && !anchor.hash) {
      event.preventDefault();
      history.pushState({}, '', anchor.pathname + (anchor.search || deviceQuery()));
      navigate();
      window.scrollTo(0, 0);
    }
  });
  byId('close').onclick = closeViewer;
  viewer.addEventListener('cancel', event => {
    event.preventDefault();
    closeViewer();
  });
  function go(direction) {
    if (!active) return;
    const item = findNeighbors(active)[direction];
    if (!item) return;
    if (viewedPair && pairs.get(item.id) === viewedPair) {
      playPair = false;
      comparePair = false;
    }
    openWallpaper(item);
  }
  byId('previous').onclick = () => go(0);
  byId('next').onclick = () => go(1);
  viewer.addEventListener('keydown', event => {
    if (event.target === byId('motion-original') || stage.classList.contains('actual')) return;
    if (event.key === 'ArrowLeft') go(0);
    if (event.key === 'ArrowRight') go(1);
  });
  zoomButton.onclick = () => {
    const zoom = !stage.classList.contains('actual');
    setZoom(zoom);
    if (zoom && playPair) {
      playPair = false;
      syncPairPreview();
    }
  };
  for (const button of pairViews) {
    button.onclick = () => {
      const version = button.dataset.pairView;
      playPair = false;
      comparePair = version === 'compare';
      if (comparePair) {
        setZoom(false);
        syncPairPreview();
      } else {
        openWallpaper(originals.get(viewedPair[version]));
      }
    };
  }
  pairPlayback.onclick = () => {
    playPair = !playPair;
    comparePair = false;
    if (playPair) setZoom(false);
    syncPairPreview();
  };
  byId('save').onclick = () => active && toggleSave(active);
  byId('share').onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      byId('share').textContent = 'Link copied';
    } catch {
      window.prompt('Copy this wallpaper link', location.href);
    }
  };
  render();
  navigate();
}
