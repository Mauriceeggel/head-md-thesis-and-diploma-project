/* =========================================================
   Library of digital sounds

   - La liste des sons vient de sounds.json (généré par build.py).
   - Chaque point de la carte est un son : survol = écoute,
     clic = fiche du son (infos, tags, notes).
   - "Filters" : des critères (Function, Diegesis…) qui contiennent
     des tags. On tague un son depuis sa fiche. On peut créer,
     renommer, recolorer et supprimer critères et tags.
   - Les points flottent doucement ; au survol ils grossissent.
   - Sans filtre choisi : un amas (et une couleur) par dossier.
   - On peut choisir un ou plusieurs filtres : les sons se regroupent
     selon les filtres qu'ils ont (un amas par filtre, et un amas
     "entre les deux" pour les sons qui en ont plusieurs) et prennent
     la couleur du filtre, ou le mélange des couleurs de leurs filtres.
   - Tous les sons restent toujours visibles : ceux qui ne correspondent
     pas aux filtres (dossier, filtres, recherche) deviennent gris et
     plus petits, regroupés à l'écart ("other").
     Clic sur le nom d'un critère = choisir tous ses filtres.
   - La colonne de gauche est réduite : elle s'ouvre au survol.
   - Dans chaque amas, un son est placé selon ce qu'on entend :
     gauche = sombre, droite = brillant ; bas = tonal, haut = bruité.
   - Tout ce qu'on ajoute est sauvegardé dans le navigateur
     (localStorage). "Export" télécharge un tags.json : posé dans ce
     dossier, il sert de point de départ à tous les visiteurs du site.
   ========================================================= */

(function () {

  const STORE_KEY = "sound-library-v1";

  // Couleurs des dossiers et des nouveaux tags (assez soutenues pour un fond blanc)
  const PALETTE = [
    "#e63946", "#1d8fe1", "#e3a300", "#1fa35b", "#f0761a",
    "#8a4fff", "#e0479e", "#11a3a0", "#4f63e0", "#7aab00"
  ];
  const NONE_COLOR = "#b4b4b4";
  const FONT = "Handjet, system-ui, sans-serif";

  // Critères proposés au premier lancement (grille du journal, 26.12.01)
  const DEFAULT_CRITERIA = [
    ["Function", ["confirmation", "error", "alert", "navigation", "progress / status", "reward", "presence / ambience", "music"]],
    ["Diegesis", ["intra-diegetic", "extra-diegetic"]],
    ["Form", ["abstract", "imitates the real"]],
    ["Trigger", ["action-based", "system-based", "world-based"]],
    ["Temporality", ["one-off", "looped", "continuous"]],
    ["Affect", []]
  ];


  /* ---------------------------------------------------------
     Éléments de la page
     --------------------------------------------------------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const app = $(".app");
  const canvas = $(".map-canvas");
  const ctx2d = canvas.getContext("2d");
  const tooltip = $(".tooltip");
  const searchInput = $(".search input");
  const folderList = $(".folder-list");
  const criteriaBox = $(".criteria");
  const infoPanel = $(".info");
  const waveCanvas = $(".wave-canvas");
  const unlockBtn = $(".sound-unlock");

  // Petit outil pour créer des éléments sans innerHTML (les noms
  // viennent de l'utilisateur, on ne les interprète jamais comme du HTML)
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const key in attrs || {}) {
      const value = attrs[key];
      if (value == null || value === false) continue;
      if (key === "class") el.className = value;
      else if (key === "style") el.style.cssText = value;
      else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
      else el.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      el.append(child instanceof Node ? child : String(child));
    }
    return el;
  }

  const uid = (prefix) => prefix + Math.random().toString(36).slice(2, 9);


  /* ---------------------------------------------------------
     Données
     --------------------------------------------------------- */
  let sounds = [];          // depuis sounds.json (+ x, y, couleur… pour la carte)
  let folders = [];
  let byId = new Map();

  // Ce qui est sauvegardé : critères/tags, tags de chaque son, notes
  let store = { version: 1, criteria: [], assign: {}, notes: {} };

  // Ce qui est affiché en ce moment
  const view = { folder: null, tags: new Set(), search: "" };   // tags = filtres choisis

  let selected = null;      // son dont la fiche est ouverte
  let hovered = null;       // son sous la souris

  function defaultStore() {
    let colorIndex = 0;
    return {
      version: 1,
      criteria: DEFAULT_CRITERIA.map(([name, tags]) => ({
        id: uid("c"),
        name,
        tags: tags.map((t) => ({ id: uid("t"), name: t, color: PALETTE[colorIndex++ % PALETTE.length] }))
      })),
      assign: {},
      notes: {}
    };
  }

  function isValidStore(data) {
    return data && Array.isArray(data.criteria) &&
      data.criteria.every((c) => c && typeof c.name === "string" && Array.isArray(c.tags));
  }

  function normalizeStore(data) {
    return {
      version: 1,
      criteria: data.criteria.map((c) => ({
        id: c.id || uid("c"),
        name: String(c.name),
        tags: c.tags.map((t, i) => ({
          id: t.id || uid("t"),
          name: String(t.name),
          color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : PALETTE[i % PALETTE.length]
        }))
      })),
      assign: data.assign && typeof data.assign === "object" ? data.assign : {},
      notes: data.notes && typeof data.notes === "object" ? data.notes : {}
    };
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (e) { /* stockage plein ou désactivé : on continue sans */ }
  }

  async function loadStore() {
    // 1. Ce que ce navigateur a déjà sauvegardé
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY));
      if (isValidStore(saved)) return normalizeStore(saved);
    } catch (e) { /* rien de sauvegardé */ }

    // 2. Le tags.json publié avec le site (s'il existe)
    try {
      const res = await fetch("tags.json", { cache: "no-cache" });
      if (res.ok) {
        const data = await res.json();
        if (isValidStore(data)) return normalizeStore(data);
      }
    } catch (e) { /* pas de tags.json */ }

    // 3. Les critères par défaut
    return defaultStore();
  }

  const tagsOf = (sound) => store.assign[sound.id] || [];

  function findTag(tagId) {
    for (const crit of store.criteria) {
      const tag = crit.tags.find((t) => t.id === tagId);
      if (tag) return { crit, tag };
    }
    return null;
  }

  function folderColor(folder) {
    return PALETTE[Math.max(0, folders.indexOf(folder)) % PALETTE.length];
  }


  /* ---------------------------------------------------------
     Filtres : quels sons sont visibles
     --------------------------------------------------------- */
  function matches(sound) {
    if (view.folder && sound.folder !== view.folder) return false;
    if (view.search) {
      const q = view.search.toLowerCase();
      const tagNames = tagsOf(sound).map((id) => (findTag(id) || { tag: { name: "" } }).tag.name);
      const hay = [sound.name, sound.folder, ...tagNames].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  // Filtres choisis, dans l'ordre de la colonne de gauche
  function selectedTags() {
    const list = [];
    for (const crit of store.criteria) {
      for (const tag of crit.tags) if (view.tags.has(tag.id)) list.push(tag);
    }
    return list;
  }

  // Groupe (amas) d'un son : son dossier, ou la combinaison des
  // filtres choisis qu'il possède
  const OTHER = () => ({ key: "none", label: "other", color: NONE_COLOR, order: 999, tags: [], faint: true });

  function groupOf(sound, chosen) {
    if (!matches(sound)) return OTHER();
    if (!chosen.length) {
      return { key: "f:" + sound.folder, label: sound.folder, color: folderColor(sound.folder), order: folders.indexOf(sound.folder), tags: [] };
    }
    const assigned = tagsOf(sound);
    const mine = chosen.filter((t) => assigned.includes(t.id));
    if (!mine.length) return OTHER();
    return {
      key: mine.map((t) => t.id).join("+"),
      label: mine.map((t) => t.name).join(" + "),
      color: mixColors(mine.map((t) => t.color)),
      order: chosen.indexOf(mine[0]) + mine.length * 0.01,
      tags: mine
    };
  }

  /* Mélange de couleurs dans l'espace OKLab : le mélange paraît
     naturel à l'œil (rouge + bleu = violet lumineux, pas un brun terne) */
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }
  function rgbToHex(rgb) {
    return "#" + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
  }
  function toLinear(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  function fromLinear(c) { return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055); }
  function rgbToOklab([r, g, b]) {
    r = toLinear(r); g = toLinear(g); b = toLinear(b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    ];
  }
  function oklabToRgb([L, A, B]) {
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
    return [
      fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)
    ];
  }
  function mixColors(hexes) {
    if (hexes.length === 1) return hexes[0];
    const labs = hexes.map((h) => rgbToOklab(hexToRgb(h)));
    const avg = [0, 1, 2].map((i) => labs.reduce((sum, lab) => sum + lab[i], 0) / labs.length);
    return rgbToHex(oklabToRgb(avg));
  }


  /* ---------------------------------------------------------
     Placement des points sur la carte
     --------------------------------------------------------- */
  let groups = [];          // amas affichés : { key, label, color, x, y, r, sounds }

  // Rang (0 → 1) de chaque son pour une mesure, sur toute la bibliothèque :
  // les points s'étalent régulièrement même si les valeurs sont serrées.
  function computeRanks() {
    const rank = (key) => {
      const sorted = sounds.slice().sort((a, b) => a[key] - b[key]);
      sorted.forEach((s, i) => { s["r_" + key] = sorted.length > 1 ? i / (sorted.length - 1) : 0.5; });
    };
    rank("brightness");
    rank("noisiness");
  }

  // Petit décalage stable par son, pour éviter les alignements parfaits
  function hash(str) {
    let x = 2166136261;
    for (let i = 0; i < str.length; i++) x = Math.imul(x ^ str.charCodeAt(i), 16777619);
    return ((x >>> 0) % 1000) / 1000;
  }

  const SPACING = 15;       // distance minimale entre deux points (unités de la carte)

  function layout(fit) {
    const map = new Map();
    const chosen = selectedTags();
    for (const s of sounds) {
      const g = groupOf(s, chosen);
      if (!map.has(g.key)) map.set(g.key, Object.assign(g, { sounds: [] }));
      map.get(g.key).sounds.push(s);
      s.visible = true;
      s.color = g.color;          // couleur visée ; l'affichage y glisse doucement
      s.faint = !!g.faint;
      s.group = g;
    }

    groups = Array.from(map.values()).sort((a, b) => a.order - b.order || b.sounds.length - a.sounds.length);

    // 1. Disposition interne de chaque amas
    for (const g of groups) {
      const n = g.sounds.length;
      g.r = SPACING * 0.85 * Math.sqrt(n) + 22;
      const pts = g.sounds.map((s) => {
        // carré [-1, 1] → disque (pour garder un amas rond)
        let u = s.r_brightness * 2 - 1 + (hash(s.id) - 0.5) * 0.12;
        let v = s.r_noisiness * 2 - 1 + (hash(s.id + "y") - 0.5) * 0.12;
        const px = u * Math.sqrt(1 - (v * v) / 2);
        const py = v * Math.sqrt(1 - (u * u) / 2);
        return { s, x: px * g.r * 0.82, y: -py * g.r * 0.82 };
      });
      relax(pts, g.r);
      g.local = pts;
    }

    // 2. Disposition des amas les uns par rapport aux autres
    if (chosen.length) packAround(groups, chosen); else packGroups(groups);

    for (const g of groups) {
      for (const p of g.local) {
        p.s.tx = g.x + p.x;
        p.s.ty = g.y + p.y;
        // Un son qui apparaît naît au centre de son amas
        if (p.s.alpha < 0.05) { p.s.x = g.x; p.s.y = g.y; }
      }
    }

    updateEmptyState();
    if (fit) fitView(true);
  }

  /* Placement quand des filtres sont choisis : chaque filtre a un
     point d'ancrage sur un cercle ; un amas va vers la moyenne des
     ancrages de ses filtres (un son "A + B" se place entre A et B).
     Les sons sans filtre choisi ("other") vont en bas, à l'écart. */
  function packAround(list, chosen) {
    const GAP = 40;
    const n = chosen.length;
    const ring = n > 1 ? Math.max(170, list.reduce((sum, g) => sum + g.r, 0) * 0.55) : 0;
    const anchor = new Map(chosen.map((t, i) => {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      return [t.id, [Math.cos(a) * ring * 1.3, Math.sin(a) * ring]];
    }));
    const maxR = Math.max(...list.map((g) => g.r));

    const onlyOther = list.every((g) => g.faint);
    for (const g of list) {
      if (g.faint) {
        g.wantX = 0;
        g.wantY = onlyOther ? 0 : ring + maxR + g.r + GAP * 2;
      } else {
        g.wantX = g.tags.reduce((sum, t) => sum + anchor.get(t.id)[0], 0) / g.tags.length;
        g.wantY = g.tags.reduce((sum, t) => sum + anchor.get(t.id)[1], 0) / g.tags.length;
      }
      g.x = g.wantX + (hash(g.key) - 0.5);
      g.y = g.wantY + (hash(g.key + "y") - 0.5);
    }
    for (let it = 0; it < 300; it++) {
      for (const g of list) {           // ressort vers la place voulue
        g.x += (g.wantX - g.x) * 0.05;
        g.y += (g.wantY - g.y) * 0.05;
      }
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i], b = list[j];
          const dx = b.x - a.x, dy = b.y - a.y;
          const d = Math.hypot(dx, dy) || 0.01;
          const min = a.r + b.r + GAP;
          if (d < min) {
            const push = (min - d) / 2 / d;
            a.x -= dx * push; a.y -= dy * push;
            b.x += dx * push; b.y += dy * push;
          }
        }
      }
    }
  }

  // Écarte les points trop proches, et garde-les dans leur amas
  function relax(pts, radius) {
    if (pts.length > 1500) return;      // trop de points : on garde la position brute
    for (let it = 0; it < 40; it++) {
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const a = pts[i], b = pts[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          let d = Math.hypot(dx, dy);
          if (d < SPACING) {
            if (d < 0.01) { dx = hash(a.s.id + j) - 0.5; dy = hash(b.s.id + i) - 0.5; d = Math.hypot(dx, dy) || 1; }
            const push = (SPACING - d) / 2 / d;
            a.x -= dx * push; a.y -= dy * push;
            b.x += dx * push; b.y += dy * push;
          }
        }
      }
      for (const p of pts) {
        const d = Math.hypot(p.x, p.y);
        if (d > radius) { p.x *= radius / d; p.y *= radius / d; }
      }
    }
  }

  // Range les amas (cercles) sans qu'ils se chevauchent, serrés au centre
  function packGroups(all) {
    const other = all.find((g) => g.faint);
    const list = all.filter((g) => !g.faint);
    packCore(list);
    if (other) {
      const bottom = list.length ? Math.max(...list.map((g) => g.y + g.r)) : -other.r - 80;
      other.x = 0;
      other.y = bottom + other.r + 80;
    }
  }

  function packCore(list) {
    if (!list.length) return;
    if (list.length === 1) { list[0].x = 0; list[0].y = 0; return; }
    const GAP = 46;
    list.forEach((g, i) => {
      const angle = i * 2.39996;       // angle d'or : répartition régulière
      const dist = 60 * Math.sqrt(i + 0.5);
      g.x = Math.cos(angle) * dist * 1.4;
      g.y = Math.sin(angle) * dist;
    });
    for (let it = 0; it < 300; it++) {
      for (const g of list) { g.x *= 0.985; g.y *= 0.985; }   // attraction vers le centre
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i], b = list[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          const d = Math.hypot(dx, dy) || 0.01;
          const min = a.r + b.r + GAP;
          if (d < min) {
            const push = (min - d) / 2 / d;
            a.x -= dx * push * 1.15; a.y -= dy * push;   // un peu plus large que haut
            b.x += dx * push * 1.15; b.y += dy * push;
          }
        }
      }
    }
  }


  /* ---------------------------------------------------------
     Caméra : déplacement et zoom de la carte
     --------------------------------------------------------- */
  const cam = { x: 0, y: 0, scale: 1 };
  let camTarget = null;     // animation vers une vue (changement de filtre, recadrage)
  let userMoved = false;    // l'utilisateur a zoomé / déplacé la carte lui-même
  let width = 0, height = 0, dpr = 1;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }

  const toScreen = (x, y) => [(x - cam.x) * cam.scale + width / 2, (y - cam.y) * cam.scale + height / 2];
  const toWorld = (sx, sy) => [(sx - width / 2) / cam.scale + cam.x, (sy - height / 2) / cam.scale + cam.y];

  function fitView(animate) {
    if (!groups.length || !width) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const g of groups) {
      minX = Math.min(minX, g.x - g.r); maxX = Math.max(maxX, g.x + g.r);
      minY = Math.min(minY, g.y - g.r - 28); maxY = Math.max(maxY, g.y + g.r);
    }
    const scale = Math.min(4, (width - 80) / (maxX - minX), (height - 110) / (maxY - minY));
    const target = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 - 6 / scale, scale };
    userMoved = false;
    if (animate) camTarget = target;
    else Object.assign(cam, target);
  }

  function zoomAt(factor, sx, sy) {
    camTarget = null;
    userMoved = true;
    const [wx, wy] = toWorld(sx, sy);
    cam.scale = Math.min(12, Math.max(0.15, cam.scale * factor));
    const [nx, ny] = toWorld(sx, sy);
    cam.x += wx - nx;
    cam.y += wy - ny;
  }


  /* ---------------------------------------------------------
     Dessin (à chaque image)
     --------------------------------------------------------- */
  let level = 0;            // volume du son en cours (pour faire "respirer" le point)

  function frame() {
    // Animation des points vers leur place, et de la caméra
    for (const s of sounds) {
      const targetAlpha = s.visible ? 1 : 0;
      s.alpha += (targetAlpha - s.alpha) * 0.14;
      if (s.tx != null) {
        s.x += (s.tx - s.x) * 0.12;
        s.y += (s.ty - s.y) * 0.12;
      }
      // couleur : glisse vers la nouvelle couleur
      const target = hexToRgb(s.color || NONE_COLOR);
      if (!s.rgb) s.rgb = target.slice();
      for (let i = 0; i < 3; i++) s.rgb[i] += (target[i] - s.rgb[i]) * 0.1;
      // grossit au survol
      const hot = s === hovered || s === selected;
      s.grow += ((hot ? 1.8 : 1) - s.grow) * 0.2;
    }
    if (camTarget) {
      cam.x += (camTarget.x - cam.x) * 0.14;
      cam.y += (camTarget.y - cam.y) * 0.14;
      cam.scale += (camTarget.scale - cam.scale) * 0.14;
      const done = Math.abs(camTarget.scale - cam.scale) < 0.001 &&
        Math.abs(camTarget.x - cam.x) * cam.scale < 0.5 &&
        Math.abs(camTarget.y - cam.y) * cam.scale < 0.5;
      if (done) { Object.assign(cam, camTarget); camTarget = null; }
    }
    level += (currentLevel() - level) * 0.3;
    updateTransport();

    draw();
    requestAnimationFrame(frame);
  }

  function draw() {
    const c = ctx2d;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, width, height);

    const dotR = Math.min(9, Math.max(2.5, 4.2 * Math.sqrt(cam.scale)));

    // Halos et noms des amas
    for (const g of groups) {
      const [gx, gy] = toScreen(g.x, g.y);
      const gr = g.r * cam.scale;
      if (!g.faint) {
        const grad = c.createRadialGradient(gx, gy, 0, gx, gy, gr * 1.25);
        grad.addColorStop(0, hexA(g.color, 0.07));
        grad.addColorStop(1, hexA(g.color, 0));
        c.fillStyle = grad;
        c.beginPath();
        c.arc(gx, gy, gr * 1.25, 0, Math.PI * 2);
        c.fill();
      }
      if (g.label) {
        c.font = "600 15px " + FONT;
        c.textAlign = "center";
        c.textBaseline = "bottom";
        c.fillStyle = g.faint ? "#9a9a9a" : hexA(g.color, 0.9);
        c.fillText(g.label.toUpperCase() + "  " + g.sounds.length, gx, gy - gr - 8);
      }
    }

    // Points (qui flottent doucement)
    const time = performance.now() / 1000;
    for (const s of sounds) {
      if (s.alpha < 0.02) { s.sx = null; continue; }
      const drift = 2.2 + Math.min(3, cam.scale);          // amplitude en pixels
      let [x, y] = toScreen(s.x, s.y);
      x += Math.sin(time * (0.35 + s.phase * 0.25) + s.phase * 6.28) * drift;
      y += Math.cos(time * (0.3 + s.phase2 * 0.25) + s.phase2 * 6.28) * drift;
      s.sx = x; s.sy = y;                                  // position affichée (pour le survol)
      if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;

      const isPlaying = playing && playing.sound === s;
      let r = dotR * s.grow * (s.faint ? 0.55 : 1);
      if (isPlaying) r += level * 8;

      const color = rgbToHex(s.rgb);
      c.globalAlpha = s.alpha * (s.faint ? 0.55 : 1);
      c.fillStyle = color;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();

      if (isPlaying) {
        // onde qui s'éloigne pendant la lecture
        const t = playProgress();
        c.strokeStyle = hexA(color, 0.6 * (1 - t));
        c.lineWidth = 1;
        c.beginPath();
        c.arc(x, y, r + 6 + t * 40, 0, Math.PI * 2);
        c.stroke();
      }
      if (s === selected) {
        c.strokeStyle = "#111";
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(x, y, r + 4, 0, Math.PI * 2);
        c.stroke();
      }
    }
    c.globalAlpha = 1;

    drawWave();
  }

  function hexA(hex, alpha) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  function updateEmptyState() {
    $(".map-empty").hidden = sounds.length > 0;
  }



  /* ---------------------------------------------------------
     Son : Web Audio (lecture instantanée au survol)
     --------------------------------------------------------- */
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audio = new AudioCtx();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  const master = audio.createGain();
  analyser.connect(master).connect(audio.destination);
  const levelData = new Float32Array(analyser.fftSize);

  /* Deux façons de lire un son :
     - son court (bruitage) : décodé en mémoire → lecture instantanée au survol
     - son long (musique, > 20 s) : lu en continu pendant le chargement
       (élément <audio>), pour ne pas décoder des minutes de son d'un coup */
  const LONG = 20;
  const isLong = (s) => s.duration > LONG;

  const buffers = new Map();        // id → Promise<AudioBuffer> (sons courts)
  const media = new Map();          // id → { el, gain } (sons longs)
  let playing = null;               // son en cours : { sound, kind, source | el, gain, start }
  let paused = null;                // son arrêté en cours de route : { sound, offset }
  let lastSound = null;             // dernier son joué (pour le bouton du lecteur)
  let playToken = 0;

  const soundUrl = (s) => s.file.split("/").map(encodeURIComponent).join("/");

  function loadBuffer(s) {
    if (!buffers.has(s.id)) {
      const p = fetch(soundUrl(s))
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then((data) => new Promise((resolve, reject) => audio.decodeAudioData(data, resolve, reject)));
      p.catch(() => buffers.delete(s.id));
      buffers.set(s.id, p);
    }
    return buffers.get(s.id);
  }

  function mediaFor(s) {
    if (!media.has(s.id)) {
      const el = new Audio();
      el.preload = "metadata";
      el.src = soundUrl(s);
      const gain = audio.createGain();
      audio.createMediaElementSource(el).connect(gain).connect(analyser);
      media.set(s.id, { el, gain });
    }
    return media.get(s.id);
  }

  // Joue un son depuis "offset" secondes (0 = début)
  async function play(s, offset) {
    if (audio.state !== "running") {
      try { await audio.resume(); } catch (e) { /* bloqué tant qu'on n'a pas cliqué */ }
      if (audio.state !== "running") { unlockBtn.hidden = false; return; }
    }
    const token = ++playToken;
    offset = Math.max(0, offset || 0);

    if (isLong(s)) {
      const m = mediaFor(s);
      stop();
      const t = audio.currentTime;
      m.gain.gain.cancelScheduledValues(t);
      m.gain.gain.setValueAtTime(1, t);
      try { m.el.currentTime = offset; } catch (e) { /* pas encore prêt */ }
      try { await m.el.play(); } catch (e) { return; }
      if (token !== playToken) { m.el.pause(); return; }
      playing = { sound: s, kind: "media", el: m.el, gain: m.gain };
      m.el.onended = () => { if (playing && playing.el === m.el) ended(); };
    } else {
      let buffer;
      try { buffer = await loadBuffer(s); } catch (e) { return; }
      if (token !== playToken) return;        // un autre son a été demandé entre-temps
      stop();
      const source = audio.createBufferSource();
      const gain = audio.createGain();
      source.buffer = buffer;
      source.connect(gain).connect(analyser);
      offset = Math.min(offset, Math.max(0, buffer.duration - 0.01));
      source.start(0, offset);
      playing = { sound: s, kind: "buffer", source, gain, start: audio.currentTime - offset };
      source.onended = () => { if (playing && playing.source === source) ended(); };
    }
    lastSound = s;
    paused = null;
    updatePlayButtons();
  }

  function ended() {
    playing = null;
    paused = null;
    updatePlayButtons();
  }

  // Arrête le son en cours (petit fondu pour éviter un clic)
  function stop() {
    if (!playing) return;
    const p = playing;
    playing = null;
    const t = audio.currentTime;
    p.gain.gain.cancelScheduledValues(t);
    p.gain.gain.setValueAtTime(p.gain.gain.value, t);
    p.gain.gain.linearRampToValueAtTime(0, t + 0.04);
    if (p.kind === "media") {
      const el = p.el;
      setTimeout(() => { if (!playing || playing.el !== el) el.pause(); }, 60);
    } else {
      try { p.source.stop(t + 0.05); } catch (e) { /* déjà arrêté */ }
    }
    updatePlayButtons();
  }

  // Position (en secondes) dans le son en cours ou arrêté
  function position() {
    if (playing) return playing.kind === "media" ? playing.el.currentTime : audio.currentTime - playing.start;
    if (paused) return paused.offset;
    return 0;
  }

  function durationOf(s) {
    const m = s && media.get(s.id);
    return m && isFinite(m.el.duration) ? m.el.duration : (s ? s.duration : 0);
  }

  // Arrêt en gardant la position, pour reprendre au même endroit
  function pause() {
    if (!playing) return;
    const s = playing.sound;
    const offset = position();
    stop();
    paused = { sound: s, offset };
    updatePlayButtons();
  }

  // Le son que le lecteur du bas contrôle
  const transportSound = () => (playing && playing.sound) || (paused && paused.sound) || lastSound || selected;

  // Lecture / arrêt (reprend là où on s'était arrêté)
  function togglePlay(s) {
    s = s || transportSound();
    if (!s) return;
    if (playing && playing.sound === s) { pause(); return; }
    const resume = paused && paused.sound === s && paused.offset < durationOf(s) - 0.05;
    play(s, resume ? paused.offset : 0);
  }

  // Déplacer la position : continue de jouer si le son jouait, sinon garde la position
  function seek(s, time) {
    if (!s) return;
    if (playing && playing.sound === s) play(s, time);
    else { paused = { sound: s, offset: time }; lastSound = s; updatePlayButtons(); }
  }

  function playProgress() {
    if (!playing) return 0;
    return Math.min(1, position() / (durationOf(playing.sound) || 1));
  }

  function currentLevel() {
    if (!playing) return 0;
    analyser.getFloatTimeDomainData(levelData);
    let sum = 0;
    for (let i = 0; i < levelData.length; i++) sum += levelData[i] * levelData[i];
    return Math.min(1, Math.sqrt(sum / levelData.length) * 3);
  }

  /* Volume général (sauvegardé dans le navigateur) */
  const VOLUME_KEY = "sound-library-volume";
  const volumeRange = $(".volume-range");
  const muteBtn = $(".mute-btn");
  let muted = false;

  function applyVolume() {
    const v = Number(volumeRange.value);
    // courbe en carré : le curseur suit mieux l'oreille
    master.gain.setTargetAtTime(muted ? 0 : v * v, audio.currentTime, 0.015);
    volumeRange.style.setProperty("--fill", v * 100 + "%");
    muteBtn.setAttribute("aria-pressed", muted || v === 0 ? "true" : "false");
    muteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
  }

  try {
    const saved = JSON.parse(localStorage.getItem(VOLUME_KEY));
    if (saved) { volumeRange.value = saved.volume; muted = !!saved.muted; }
  } catch (e) { /* pas de réglage sauvegardé */ }
  applyVolume();

  function saveVolume() {
    try { localStorage.setItem(VOLUME_KEY, JSON.stringify({ volume: Number(volumeRange.value), muted })); } catch (e) { /* tant pis */ }
  }

  volumeRange.addEventListener("input", () => { muted = false; applyVolume(); saveVolume(); });
  muteBtn.addEventListener("click", () => { muted = !muted; applyVolume(); saveVolume(); });

  /* Lecteur du bas : bouton lecture / arrêt et barre de position */
  const transportBtn = $(".transport-btn");
  const seekRange = $(".seek-range");
  const transportName = $(".transport-name");
  const transportTime = $(".transport-time");
  let seeking = false;              // l'utilisateur fait glisser la barre

  const formatTime = (t) => {
    t = Math.max(0, Math.floor(t || 0));
    return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
  };

  transportBtn.addEventListener("click", () => togglePlay());

  seekRange.addEventListener("input", () => {
    seeking = true;
    const s = transportSound();
    const t = (seekRange.value / 1000) * durationOf(s);
    seekRange.style.setProperty("--fill", seekRange.value / 10 + "%");
    transportTime.textContent = formatTime(t) + " / " + formatTime(durationOf(s));
  });
  seekRange.addEventListener("change", () => {
    const s = transportSound();
    seek(s, (seekRange.value / 1000) * durationOf(s));
    seeking = false;
  });

  // Mise à jour à chaque image (appelée par frame)
  let shownName = null;
  function updateTransport() {
    const s = transportSound();
    if (s !== shownName) {
      shownName = s;
      transportName.textContent = s ? s.name : "No sound";
      transportName.title = s ? s.name + " — " + s.folder : "";
      seekRange.disabled = !s;
    }
    if (!s || seeking) return;
    const dur = durationOf(s);
    const pos = playing && playing.sound === s ? position() : paused && paused.sound === s ? paused.offset : 0;
    const ratio = dur ? Math.min(1, pos / dur) : 0;
    seekRange.value = Math.round(ratio * 1000);
    seekRange.style.setProperty("--fill", ratio * 100 + "%");
    transportTime.textContent = formatTime(pos) + " / " + formatTime(dur);
  }

  function updatePlayButtons() {
    const on = !!playing && playing.sound === transportSound();
    transportBtn.classList.toggle("is-playing", on);
    transportBtn.setAttribute("aria-label", on ? "Stop" : "Play");
    updatePlayButton();
  }

  // Le navigateur bloque le son tant qu'on n'a pas cliqué dans la page
  function unlock() {
    audio.resume().then(() => { if (audio.state === "running") unlockBtn.hidden = true; });
  }
  document.addEventListener("pointerdown", unlock, { capture: true });
  document.addEventListener("keydown", unlock, { capture: true });
  unlockBtn.addEventListener("click", unlock);

  // Précharge les sons en arrière-plan (3 à la fois) pour un survol sans délai
  function preload() {
    if (sounds.length > 400) return;      // grosse bibliothèque : chargement au survol seulement
    const queue = sounds.filter((s) => !isLong(s));
    const next = () => { const s = queue.shift(); if (s) loadBuffer(s).catch(() => {}).finally(next); };
    for (let i = 0; i < 3; i++) next();
  }


  /* ---------------------------------------------------------
     Souris / doigt sur la carte
     --------------------------------------------------------- */
  let drag = null;

  function pick(sx, sy) {
    const dotR = Math.min(9, Math.max(2.5, 4.2 * Math.sqrt(cam.scale)));
    const reach = Math.max(10, dotR + 5);
    let best = null, bestD = reach;
    for (const s of sounds) {
      if (!s.visible || s.alpha < 0.5 || s.sx == null) continue;
      const x = s.sx, y = s.sy;
      const d = Math.hypot(x - sx, y - sy);
      if (d < bestD) { best = s; bestD = d; }
    }
    return best;
  }

  function localPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse") closeSidebar(true);
    const [sx, sy] = localPoint(event);
    drag = { sx, sy, camX: cam.x, camY: cam.y, moved: false, id: event.pointerId };
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", (event) => {
    const [sx, sy] = localPoint(event);

    if (drag) {
      const dx = sx - drag.sx, dy = sy - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        camTarget = null;
        userMoved = true;
        canvas.classList.add("is-dragging");
        setHovered(null);
      }
      if (drag.moved) {
        cam.x = drag.camX - dx / cam.scale;
        cam.y = drag.camY - dy / cam.scale;
        return;
      }
    }

    const s = pick(sx, sy);
    if (s !== hovered) {
      setHovered(s);
      if (s) play(s);
    }
    if (s) moveTooltip(sx, sy);
  });

  canvas.addEventListener("pointerup", (event) => {
    const [sx, sy] = localPoint(event);
    const wasDrag = drag && drag.moved;
    drag = null;
    canvas.classList.remove("is-dragging");
    if (wasDrag) return;
    const s = pick(sx, sy);
    if (s) {
      openInfo(s);
      // Sur écran tactile il n'y a pas de survol : le toucher joue le son
      if (event.pointerType !== "mouse") play(s);
    } else {
      closeInfo();
    }
  });

  canvas.addEventListener("pointerleave", () => { if (!drag) setHovered(null); });
  canvas.addEventListener("pointercancel", () => { drag = null; canvas.classList.remove("is-dragging"); });

  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    const [sx, sy] = localPoint(event);
    // pincement sur trackpad = ctrlKey ; molette = deltaY
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
    zoomAt(factor, sx, sy);
  }, { passive: false });

  // Double-clic dans le vide : recadrer sur tous les sons
  canvas.addEventListener("dblclick", (event) => {
    const [sx, sy] = localPoint(event);
    if (!pick(sx, sy)) fitView(true);
  });

  function setHovered(s) {
    hovered = s;
    canvas.classList.toggle("is-pointing", !!s);
    if (!s) { tooltip.hidden = true; return; }
    tooltip.replaceChildren(s.name, h("small", null, s.group && s.group.label ? s.group.label : s.folder));
    tooltip.hidden = false;
  }

  function moveTooltip(sx, sy) {
    const w = tooltip.offsetWidth;
    const x = sx + 14 + w > width ? sx - 14 - w : sx + 14;
    tooltip.style.left = x + "px";
    tooltip.style.top = Math.max(4, sy - 30) + "px";
  }


  /* ---------------------------------------------------------
     Colonne de gauche : dossiers et filtres
     --------------------------------------------------------- */
  function countWith(predicate) {
    return sounds.filter(predicate).length;
  }

  function renderSidebar() {
    // Dossiers
    folderList.replaceChildren(
      h("li", null, h("button", {
        class: "row" + (view.folder === null ? " is-active" : ""), type: "button",
        onclick: () => setFolder(null)
      }, h("span", { class: "dot", style: "--c: #fff" }), h("span", { class: "row-label" }, "All sounds"),
        h("span", { class: "row-count" }, sounds.length))),
      ...folders.map((f) => h("li", null, h("button", {
        class: "row" + (view.folder === f ? " is-active" : ""), type: "button",
        onclick: () => setFolder(view.folder === f ? null : f)
      }, h("span", { class: "dot", style: "--c: " + folderColor(f) }), h("span", { class: "row-label" }, f),
        h("span", { class: "row-count" }, countWith((s) => s.folder === f)))))
    );

    $(".rail-dots").replaceChildren(...folders.map((f) => h("span", {
      class: "dot", style: "--c: " + folderColor(f) + (view.folder && view.folder !== f ? "; opacity: .25" : "")
    })));

    // Menu déroulant des sons sans aucun filtre (survol = écoute, clic = fiche)
    const untagged = sounds.filter((s) => !tagsOf(s).length);
    $(".untagged-count").textContent = untagged.length;
    $(".untagged-list").replaceChildren(...(untagged.length ? untagged.map((s) => {
      const btn = h("button", {
        class: "row" + (s === selected ? " is-active" : ""), type: "button", title: s.folder,
        onclick: () => openInfo(s)
      }, h("span", { class: "dot", style: "--c: " + folderColor(s.folder) }), h("span", { class: "row-label" }, s.name));
      btn.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") { hovered = s; play(s); } });
      btn.addEventListener("pointerleave", () => { if (hovered === s) hovered = null; });
      return h("li", null, btn);
    }) : [h("li", { class: "untagged-empty" }, "Every sound has at least one filter.")]));

    // Critères et tags
    criteriaBox.replaceChildren(...store.criteria.map((crit) => {
      const nameBtn = h("button", {
        class: "criterion-name", type: "button", title: "Map by " + crit.name,
        onclick: () => toggleCriterion(crit)
      }, crit.name);
      nameBtn.addEventListener("dblclick", () => rename(nameBtn, crit.name, (v) => { crit.name = v; }));

      return h("div", { class: "criterion" + (crit.tags.length && crit.tags.every((t) => view.tags.has(t.id)) ? " is-mapped" : "") },
        h("div", { class: "criterion-head" },
          nameBtn,
          deleteButton("Delete criterion " + crit.name, () => {
            const ids = crit.tags.map((t) => t.id);
            ids.forEach(removeTagEverywhere);
            store.criteria = store.criteria.filter((c) => c !== crit);
          })),
        h("ul", { class: "tag-list" }, crit.tags.map((tag) => tagRow(crit, tag))),
        h("form", {
          class: "add-tag",
          onsubmit: (e) => { e.preventDefault(); addTag(crit, e.target.elements[0].value); e.target.reset(); }
        }, h("input", { type: "text", placeholder: "+ add filter", "aria-label": "Add a filter to " + crit.name, maxlength: 40 }))
      );
    }));

    renderActiveFilters();
  }

  function tagRow(crit, tag) {
    const label = h("span", { class: "row-label" }, tag.name);
    const row = h("div", {
      class: "row" + (view.tags.has(tag.id) ? " is-active" : ""),
      role: "button", tabindex: 0, title: "Map by “" + tag.name + "”"
    },
    h("label", { class: "dot-picker", title: "Change color", onclick: (e) => e.stopPropagation() },
      h("span", { class: "dot", style: "--c: " + tag.color }),
      h("input", {
        type: "color", value: tag.color, "aria-label": "Color of " + tag.name,
        oninput: (e) => { tag.color = e.target.value; e.target.previousSibling.style.setProperty("--c", tag.color); layout(false); refreshInfo(); },
        onchange: () => { save(); renderSidebar(); }
      })),
    label,
    h("span", { class: "row-count" }, countWith((s) => tagsOf(s).includes(tag.id))),
    deleteButton("Delete filter " + tag.name, () => {
      removeTagEverywhere(tag.id);
      crit.tags = crit.tags.filter((t) => t !== tag);
    }));

    const toggle = () => toggleFilter(tag.id);
    row.addEventListener("click", toggle);
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    label.addEventListener("dblclick", (e) => { e.stopPropagation(); rename(label, tag.name, (v) => { tag.name = v; }); });
    return h("li", null, row);
  }

  // Bouton × qui demande une confirmation (2e clic dans les 3 secondes)
  function deleteButton(label, onDelete) {
    let timer = null;
    const btn = h("button", { class: "del-btn", type: "button", "aria-label": label, title: label }, "×");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (btn.classList.contains("is-confirm")) {
        clearTimeout(timer);
        onDelete();
        save();
        renderSidebar();
        layout(true);
        refreshInfo();
        return;
      }
      btn.classList.add("is-confirm");
      btn.textContent = "delete?";
      timer = setTimeout(() => { btn.classList.remove("is-confirm"); btn.textContent = "×"; }, 3000);
    });
    return btn;
  }

  // Renommer sur place (double-clic)
  function rename(el, current, apply) {
    const input = h("input", { class: "rename-input", type: "text", value: current, maxlength: 40 });
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      if (commit && value && value !== current) { apply(value); save(); layout(false); refreshInfo(); }
      renderSidebar();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("blur", () => finish(true));
    el.replaceWith(input);
    input.focus();
    input.select();
  }

  function addTag(crit, name) {
    name = name.trim();
    if (!name) return null;
    const existing = crit.tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing;
    const used = store.criteria.reduce((n, c) => n + c.tags.length, 0);
    const tag = { id: uid("t"), name, color: PALETTE[used % PALETTE.length] };
    crit.tags.push(tag);
    save();
    renderSidebar();
    return tag;
  }

  function removeTagEverywhere(tagId) {
    for (const id in store.assign) {
      store.assign[id] = store.assign[id].filter((t) => t !== tagId);
      if (!store.assign[id].length) delete store.assign[id];
    }
    view.tags.delete(tagId);
  }

  $(".add-criterion").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = e.target.elements[0];
    const name = input.value.trim();
    if (!name) return;
    const crit = { id: uid("c"), name, tags: [] };
    store.criteria.push(crit);
    input.value = "";
    save();
    renderSidebar();
    refreshInfo();
    const added = criteriaBox.lastElementChild;
    if (added) added.querySelector(".add-tag input").focus();
  });

  function renderActiveFilters() {
    const chips = [];
    const chip = (label, color, clear) => h("span", { class: "chip-filter" },
      color ? h("span", { class: "dot", style: "--c: " + color }) : null, label,
      h("button", { type: "button", "aria-label": "Remove filter " + label, onclick: clear }, "×"));
    if (view.folder) chips.push(chip(view.folder, folderColor(view.folder), () => setFolder(null)));
    for (const tag of selectedTags()) {
      chips.push(chip(tag.name, tag.color, () => toggleFilter(tag.id)));
    }
    if (view.search) chips.push(chip("“" + view.search + "”", null, () => { searchInput.value = ""; setSearch(""); }));
    $(".active-filters").replaceChildren(...chips);
  }

  function setFolder(f) { view.folder = f; renderSidebar(); layout(true); }
  function toggleFilter(id) {
    if (view.tags.has(id)) view.tags.delete(id); else view.tags.add(id);
    renderSidebar();
    layout(true);
  }
  // Nom d'un critère : choisit tous ses filtres (ou les retire tous)
  function toggleCriterion(crit) {
    const all = crit.tags.length && crit.tags.every((t) => view.tags.has(t.id));
    crit.tags.forEach((t) => (all ? view.tags.delete(t.id) : view.tags.add(t.id)));
    renderSidebar();
    layout(true);
  }
  function setSearch(q) { view.search = q.trim(); renderActiveFilters(); layout(true); }

  searchInput.addEventListener("input", () => setSearch(searchInput.value));

  /* Colonne de gauche : réduite, s'ouvre au survol, se referme
     quand la souris part (sauf si on est en train d'écrire dedans).
     Au toucher : on touche la bande pour ouvrir, la carte pour fermer. */
  const sidebar = $(".sidebar");
  let closeTimer = null;

  function openSidebar() {
    clearTimeout(closeTimer);
    sidebar.classList.add("is-open");
  }

  function closeSidebar(force) {
    const active = document.activeElement;
    const inside = sidebar.contains(active);
    const busy = inside && active.matches(
      ".rename-input, input[type=color], .add-tag input:not(:placeholder-shown), .add-criterion input:not(:placeholder-shown)");
    if (busy && !force) return;
    sidebar.classList.remove("is-open");
    if (inside) active.blur();
  }

  sidebar.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") openSidebar(); });
  sidebar.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse") closeTimer = setTimeout(() => closeSidebar(false), 250);
  });
  sidebar.addEventListener("click", () => { if (!sidebar.classList.contains("is-open")) openSidebar(); });
  // Clavier (Tab) : le panneau s'ouvre quand il reçoit le focus
  sidebar.addEventListener("focusin", openSidebar);
  sidebar.addEventListener("focusout", (e) => {
    if (!sidebar.contains(e.relatedTarget) && !sidebar.matches(":hover")) closeSidebar(true);
  });


  /* ---------------------------------------------------------
     Fiche d'un son
     --------------------------------------------------------- */
  const playBtn = $(".play-btn");
  const notes = $(".info-notes textarea");
  let wavePeaks = null;

  function openInfo(s) {
    const wasOpen = !infoPanel.hidden;
    selected = s;
    infoPanel.hidden = false;
    document.querySelectorAll(".untagged-list .row").forEach((row) => {
      row.classList.toggle("is-active", row.querySelector(".row-label").textContent === s.name && row.title === s.folder);
    });
    if (!sidebar.matches(":hover")) sidebar.classList.remove("is-open");
    refreshInfo();
    notes.value = store.notes[s.id] || "";
    // forme d'onde précalculée par build.py (valeurs de -100 à 100)
    wavePeaks = s.peaks && s.peaks.length ? s.peaks.map(([min, max]) => [min / 100, max / 100]) : null;
    if (!wavePeaks && !isLong(s)) {
      loadBuffer(s).then((buffer) => { if (selected === s) wavePeaks = peaks(buffer); }).catch(() => {});
    }
    // le panneau réduit la carte : on recadre au prochain redimensionnement
    if (!wasOpen) requestAnimationFrame(() => { resize(); });
  }

  function closeInfo() {
    if (infoPanel.hidden) return;
    selected = null;
    infoPanel.hidden = true;
    requestAnimationFrame(() => { resize(); });
  }

  function refreshInfo() {
    const s = selected;
    if (!s) return;
    $(".info-folder").replaceChildren(h("span", { class: "dot", style: "--c: " + folderColor(s.folder) }), s.folder);
    $(".info-name").textContent = s.name;

    const stat = (k, v) => [h("dt", null, k), h("dd", null, v)];
    $(".info-stats").replaceChildren(
      ...stat("Duration", s.duration.toFixed(2) + " s"),
      ...stat("Brightness", s.brightness + " Hz" + describe(s.r_brightness, "dark", "bright")),
      ...stat("Loudness", s.loudness + " dB RMS"),
      ...stat("File", (s.bytes / 1024).toFixed(0) + " KB")
    );

    const assigned = tagsOf(s);
    $(".info-tags").replaceChildren(...store.criteria.map((crit) => h("div", { class: "crit-block" },
      h("h3", null, crit.name),
      h("div", { class: "chips" },
        crit.tags.map((tag) => h("button", {
          class: "chip", type: "button", style: "--c: " + tag.color,
          "aria-pressed": assigned.includes(tag.id) ? "true" : "false",
          onclick: () => toggleTag(s, tag.id)
        }, h("span", { class: "dot", style: "--c: " + tag.color }), tag.name)),
        h("form", {
          class: "chip-add",
          onsubmit: (e) => {
            e.preventDefault();
            const tag = addTag(crit, e.target.elements[0].value);
            if (tag && !tagsOf(s).includes(tag.id)) toggleTag(s, tag.id);
            else refreshInfo();
          }
        }, h("input", { type: "text", placeholder: "+ new", "aria-label": "New " + crit.name + " filter", maxlength: 40 }))
      ))));

    const link = $(".info-file");
    link.href = soundUrl(s);
    link.textContent = s.file;
    updatePlayButton();
  }

  function describe(rank, low, high, only) {
    const word = rank < 0.33 ? low : rank > 0.66 ? high : "medium";
    return only ? word : " · " + word;
  }

  function toggleTag(s, tagId) {
    const list = tagsOf(s).slice();
    const i = list.indexOf(tagId);
    if (i >= 0) list.splice(i, 1); else list.push(tagId);
    if (list.length) store.assign[s.id] = list; else delete store.assign[s.id];
    save();
    renderSidebar();
    layout(false);      // si la carte est rangée par ce critère, le point rejoint son amas
    refreshInfo();
  }

  notes.addEventListener("input", () => {
    if (!selected) return;
    const text = notes.value;
    if (text.trim()) store.notes[selected.id] = text; else delete store.notes[selected.id];
    save();
  });

  playBtn.addEventListener("click", () => {
    if (!selected) return;
    togglePlay(selected);
  });

  function updatePlayButton() {
    const on = playing && selected && playing.sound === selected;
    playBtn.textContent = on ? "■" : "▶";
    playBtn.setAttribute("aria-label", on ? "Stop" : "Play");
  }

  $(".info-close").addEventListener("click", closeInfo);

  // Forme d'onde : min/max par colonne
  function peaks(buffer) {
    const data = buffer.getChannelData(0);
    const cols = 240;
    const step = Math.max(1, Math.floor(data.length / cols));
    const out = [];
    for (let i = 0; i < cols; i++) {
      let min = 0, max = 0;
      for (let j = i * step, end = Math.min(data.length, j + step); j < end; j++) {
        const v = data[j];
        if (v < min) min = v; else if (v > max) max = v;
      }
      out.push([min, max]);
    }
    return out;
  }

  function drawWave() {
    if (!selected || infoPanel.hidden) return;
    const rect = waveCanvas.getBoundingClientRect();
    const w = Math.round(rect.width * dpr), hgt = Math.round(rect.height * dpr);
    if (waveCanvas.width !== w || waveCanvas.height !== hgt) { waveCanvas.width = w; waveCanvas.height = hgt; }
    const c = waveCanvas.getContext("2d");
    c.clearRect(0, 0, w, hgt);
    if (!wavePeaks) return;

    const progress = playing && playing.sound === selected ? playProgress()
      : paused && paused.sound === selected ? paused.offset / (durationOf(selected) || 1) : -1;
    const mid = hgt / 2;
    const barW = w / wavePeaks.length;
    wavePeaks.forEach(([min, max], i) => {
      const done = progress >= 0 && i / wavePeaks.length <= progress;
      c.fillStyle = done ? selected.color : hexA(selected.color, 0.35);
      const top = mid - max * mid * 0.95;
      const bottom = mid - min * mid * 0.95;
      c.fillRect(i * barW, top, Math.max(1, barW - 0.5 * dpr), Math.max(1, bottom - top));
    });
  }

  // Clic sur la forme d'onde : lecture à partir de cet endroit
  waveCanvas.addEventListener("click", (event) => {
    if (!selected) return;
    const rect = waveCanvas.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    play(selected, Math.max(0, ratio) * durationOf(selected));
  });


  /* ---------------------------------------------------------
     Clavier : Échap ferme la fiche, ← → passe au son voisin,
     espace = lecture / arrêt du lecteur
     --------------------------------------------------------- */
  document.addEventListener("keydown", (event) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(event.target.tagName);
    if (event.key === "Escape" && !typing) { closeInfo(); return; }
    if (typing) return;
    // Espace : lecture / arrêt du lecteur (comme le bouton en bas à gauche)
    if (event.key === " ") {
      event.preventDefault();
      togglePlay();
      return;
    }
    if (!selected) return;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const list = groups.flatMap((g) => g.sounds.slice().sort((a, b) => a.tx - b.tx));
      const i = list.indexOf(selected);
      const next = list[(i + (event.key === "ArrowRight" ? 1 : -1) + list.length) % list.length];
      if (next) { openInfo(next); play(next); }
    }
  });


  /* ---------------------------------------------------------
     Export / import des filtres et tags (tags.json)
     --------------------------------------------------------- */
  $('[data-action="export"]').addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(store, null, 2)], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: "tags.json" });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $(".side-actions input[type=file]").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!isValidStore(data)) throw new Error("format");
      store = normalizeStore(data);
      view.tags.clear();
      save();
      renderSidebar();
      layout(true);
      refreshInfo();
      if (selected) notes.value = store.notes[selected.id] || "";
    } catch (e) {
      flash("This file is not a valid tags.json");
    }
  });

  function flash(message) {
    const el = $(".map-empty");
    el.textContent = message;
    el.hidden = false;
    setTimeout(() => { el.textContent = ""; updateEmptyState(); }, 2500);
  }


  /* ---------------------------------------------------------
     Démarrage
     --------------------------------------------------------- */
  new ResizeObserver(() => {
    const first = !width;
    resize();
    // la carte change de taille (fenêtre, fiche ouverte) : on garde tous les points à l'écran
    if (first || !userMoved) fitView(!first);
  }).observe(canvas);

  async function start() {
    const [library, saved] = await Promise.all([
      fetch("sounds.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => ({ folders: [], sounds: [] })),
      loadStore()
    ]);
    store = saved;
    folders = library.folders || [];
    sounds = (library.sounds || []).map((s) => Object.assign({}, s, { x: 0, y: 0, alpha: 0, grow: 1, phase: hash(s.id + "p"), phase2: hash(s.id + "q") }));
    byId = new Map(sounds.map((s) => [s.id, s]));

    if (!sounds.length) {
      const el = $(".map-empty");
      el.textContent = "No sounds yet — add folders in sound/ and run build.py";
      el.hidden = false;
    }

    computeRanks();
    renderSidebar();
    resize();
    layout(false);
    // les points partent du centre de la carte puis s'ouvrent
    sounds.forEach((s) => { s.x = s.tx * 0.2; s.y = s.ty * 0.2; });
    fitView(false);
    requestAnimationFrame(frame);
    preload();
  }

  start();

})();
