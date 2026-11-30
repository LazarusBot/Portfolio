// Construit le site statique à partir de src/
//
//   node tools/build.js         version test (pastilles, barre noire, problemes.html) → test/
//   node tools/build.js --prod  version publiée sur GitHub Pages, sans éléments de test → dist/
//
// - src/pages/*.html     pages écrites à la main ({{> partial}} et {{variable}})
// - src/projects/*.json  études de cas (importées par tools/import-framer.py)
// - src/static/          CSS, JS, données et images copiés tels quels
// Les images référencées mais absentes de src/static/assets/img sont téléchargées depuis Framer.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const PROD = process.argv.includes('--prod');
const OUT = path.join(ROOT, PROD ? 'dist' : 'test');
const TEST_ONLY_PAGES = ['problemes.html'];
const IMG_DIR = path.join(SRC, 'static', 'assets', 'img');
const read = f => fs.readFileSync(f, 'utf8');

// Version des fichiers CSS/JS calculée sur leur contenu : un navigateur ne peut pas
// garder un ancien site.js en cache après une mise à jour
const hash = f => require('crypto').createHash('md5').update(read(path.join(SRC, 'static', f))).digest('hex').slice(0, 8);
const ASSETS = ['css/style.css', 'js/site.js', 'js/micro.js', 'js/parts.js'];
const versioned = html => ASSETS.reduce((h, f) => h.split(`"${f}"`).join(`"${f}?v=${hash(f)}"`), html);

// En production : retire les pastilles de problèmes et les blocs marqués data-test-only
const clean = html => versioned(toVideo(!PROD ? html : html
  .replace(/ ?<(span|a) class="issue[^"]*"[^>]*>[^<]*<\/\1>/g, '')
  .replace(/\n?\s*<(section|div)[^>]*data-test-only[^>]*>[\s\S]*?<\/\1>/g, '')));

// Les GIF convertis par tools/convert-gifs.sh deviennent un WebP animé (une image, comme le GIF)
// ou, s'il était trop lourd en WebP, une vidéo muette en boucle
const has = (id, ext) => fs.existsSync(path.join(IMG_DIR, `${id}.${ext}`));
function toVideo(html) {
  html = html.replace(/assets\/img\/(\w+)\.gif/g, (m, id) => (has(id, 'webp') ? `assets/img/${id}.webp` : m));
  // Survol des cartes : la vidéo n'est chargée et lancée qu'au survol (voir site.js)
  html = html.replace(/<img class="card__hover" data-gif="assets\/img\/(\w+)\.gif" alt="">/g, (m, id) =>
    has(id, 'mp4') ? `<video class="card__hover" data-src="assets/img/${id}.mp4" muted loop playsinline preload="none"></video>` : m);
  return html.replace(/<img([^>]*?) src="assets\/img\/(\w+)\.gif"([^>]*)>/g, (m, before, id, after) => {
    if (!has(id, 'mp4')) return m;
    const attrs = before + after;
    const keep = (attrs.match(/ (?:class|width|height)="[^"]*"/g) || []).join('');
    const alt = attrs.match(/ alt="([^"]+)"/);
    return `<video${keep} src="assets/img/${id}.mp4"${alt ? ` aria-label="${alt[1]}"` : ''} autoplay muted loop playsinline></video>`;
  });
}
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const partials = Object.fromEntries(fs.readdirSync(path.join(SRC, 'partials'))
  .map(f => [path.basename(f, '.html'), read(path.join(SRC, 'partials', f))]));
if (PROD) partials.topbar = '';

const globals = {
  lang: 'en',
  // Aperçu sur les réseaux (og:video / og:image) : adresse absolue du site, chaque page y ajoute son chemin
  site: 'https://maxence.fyi',
  pagePath: '',
  description: 'Maxence Prioux — Product Designer moving from Toulouse to Paris.',
  chessLine: '',
  projectNav: '',
};

// Meilleur classement Chess.com (Rapid) affiché sur l'accueil. Relu à chaque build ; si Chess.com ne répond pas,
// on garde la dernière valeur enregistrée dans src/static/data/chess.json. La page le met aussi à jour en direct.
const CHESS_FILE = path.join(SRC, 'static', 'data', 'chess.json');
async function chessData() {
  const saved = JSON.parse(read(CHESS_FILE));
  try {
    const res = await fetch(`https://api.chess.com/pub/player/${saved.username}/stats`, {
      headers: { 'User-Agent': 'maxence.fyi portfolio build (contact@maxence.fyi)' }, signal: AbortSignal.timeout(8000),
    });
    const d = await res.json(), r = d.chess_rapid;
    if (!r?.last?.rating) throw new Error('pas de partie rapide');
    // Records par catégorie, avec leur date et le record d'avant (pour afficher le gain quand il est récent).
    // Chess.com ne donne pas l'ancien record : on le retient nous-mêmes quand un build voit le record monter.
    const record = (key, best, date) => {
      const before = saved.records?.[key];
      if (!best) return before ?? null;
      const prev = before && best > before.best ? before.best : before && best === before.best ? before.prev ?? null : null;
      return { best, date: date ?? before?.date ?? null, prev };
    };
    const fresh = { ...saved, rapid: { rating: r.last.rating, best: r.best?.rating ?? null, win: r.record.win, loss: r.record.loss, draw: r.record.draw },
      blitz: d.chess_blitz?.best?.rating ?? d.chess_blitz?.last?.rating ?? saved.blitz ?? null,
      puzzles: d.tactics?.highest?.rating ?? saved.puzzles ?? null,
      records: {
        rapid: record('rapid', r.best?.rating, r.best?.date),
        blitz: record('blitz', d.chess_blitz?.best?.rating, d.chess_blitz?.best?.date),
        puzzles: record('puzzles', d.tactics?.highest?.rating, d.tactics?.highest?.date),
      },
      updated: new Date().toISOString().slice(0, 10) };
    // Avatar Chess.com pour la carte de survol
    const me = await fetch(`https://api.chess.com/pub/player/${saved.username}`, { signal: AbortSignal.timeout(8000) }).then(r => r.json()).catch(() => null);
    if (me?.avatar) await saveAvatar(me.avatar, 'chess-avatar.jpg');
    fs.writeFileSync(CHESS_FILE, JSON.stringify(fresh, null, 2) + '\n');
    return fresh;
  } catch (e) {
    console.warn(`  ! Chess.com indisponible (${e.message}), dernière valeur gardée`);
    return saved;
  }
}
// Dernier push GitHub, quel que soit le dépôt (comme Chess.com : relu au build, gardé si GitHub ne répond pas, mis à jour en direct par la page)
const GITHUB_FILE = path.join(SRC, 'static', 'data', 'github.json');
const latestPush = (repos, events) => [
  ...(Array.isArray(repos) ? repos : []).map(r => ({ repo: r.name, pushed: r.pushed_at })),
  ...(Array.isArray(events) ? events : []).filter(e => e.type === 'PushEvent').map(e => ({ repo: e.repo.name.split('/')[1], pushed: e.created_at })),
].filter(p => p.pushed).sort((a, b) => b.pushed.localeCompare(a.pushed));
// Avatar d'un profil (GitHub, Duolingo) copié dans le site au build : la carte de survol ne dépend pas de leurs serveurs.
// Si le téléchargement échoue, l'avatar déjà enregistré reste.
async function saveAvatar(url, name) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (maxence.fyi portfolio build)' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(res.status);
    fs.writeFileSync(path.join(IMG_DIR, name), Buffer.from(await res.arrayBuffer()));
  } catch (e) { console.warn(`  ! avatar ${name} non téléchargé (${e.message})`); }
}
// Grille d'activité de la carte GitHub : mes commits de l'année sur mes dépôts publics, comptés par jour.
// (Le graphe officiel de GitHub compte 0 pour ce compte, il ne sert pas.) Une case par jour, semaines du dimanche au samedi
// comme sur GitHub, niveau 0 à 4 selon le nombre de commits.
async function githubActivity(user) {
  const headers = { 'User-Agent': 'maxence.fyi portfolio build (contact@maxence.fyi)', ...(process.env.GITHUB_TOKEN && { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }) };
  const get = url => fetch(url, { headers, signal: AbortSignal.timeout(8000) }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
  const day = d => d.toISOString().slice(0, 10);
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 364 - start.getUTCDay());
  const counts = {};
  const repos = (await get(`https://api.github.com/users/${user}/repos?per_page=100&type=owner`)).filter(r => !r.fork && new Date(r.pushed_at) >= start);
  for (const r of repos) {
    for (let page = 1; page <= 10; page++) {
      const list = await get(`https://api.github.com/repos/${user}/${r.name}/commits?author=${user}&since=${start.toISOString()}&per_page=100&page=${page}`);
      list.forEach(c => { const d = c.commit.author.date.slice(0, 10); counts[d] = (counts[d] || 0) + 1; });
      if (list.length < 100) break;
    }
  }
  let days = '', total = 0;
  for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const n = counts[day(d)] || 0; total += n;
    days += n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : n <= 9 ? 3 : 4;
  }
  return { start: day(start), days, total };
}
async function githubData() {
  const saved = JSON.parse(read(GITHUB_FILE));
  try {
    // Mes dépôts (à jour) + l'activité publique (pushs sur les dépôts des autres, avec du retard) : on garde le plus récent
    const get = q => fetch(`https://api.github.com/users/${saved.user}${q ? `/${q}` : ''}`, {
      headers: { 'User-Agent': 'maxence.fyi portfolio build (contact@maxence.fyi)', ...(process.env.GITHUB_TOKEN && { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }) }, signal: AbortSignal.timeout(8000),
    }).then(r => r.json());
    const [repos, events] = await Promise.all([get('repos?sort=pushed&per_page=1'), get('events/public?per_page=100')]);
    const [last] = latestPush(repos, events);
    if (!last) throw new Error('pas de push');
    const me = await get('').catch(() => null);
    if (me?.avatar_url) await saveAvatar(`${me.avatar_url}&s=96`, 'github-avatar.png');
    const activity = await githubActivity(saved.user).catch(e => { console.warn(`  ! activité GitHub non lue (${e.message})`); return saved.activity ?? null; });
    const { message, ...kept } = saved;
    const fresh = { ...kept, ...last, repos: me?.public_repos ?? saved.repos ?? null, activity };
    fs.writeFileSync(GITHUB_FILE, JSON.stringify(fresh, null, 2) + '\n');
    return fresh;
  } catch (e) {
    console.warn(`  ! GitHub indisponible (${e.message}), dernière valeur gardée`);
    return saved;
  }
}
// Série Duolingo (API non officielle, sans clé ; Duolingo refuse les navigateurs : lue au build seulement).
// On garde la langue en cours et les dates de la série, la page masque la série si elle est cassée depuis le build.
const DUO_FILE = path.join(SRC, 'static', 'data', 'duolingo.json');
// Langues qu'on ne montre pas sur la carte
const DUO_HIDDEN = ['Spanish'];
async function duolingoData() {
  const saved = JSON.parse(read(DUO_FILE));
  try {
    const res = await fetch(`https://www.duolingo.com/2017-06-30/users?username=${saved.username}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (maxence.fyi portfolio build)' }, signal: AbortSignal.timeout(8000),
    });
    const u = (await res.json()).users?.[0];
    if (!u) throw new Error('profil introuvable');
    const s = u.streakData?.currentStreak;
    const course = u.courses?.find(c => c.id === u.currentCourseId)?.title?.replace(/ \(.*\)$/, '') ?? null;
    // Pour la carte de survol : début de la série, XP total, chaque langue et son XP, l'avatar
    const courses = (u.courses || []).map(c => ({ title: c.title.replace(/ \(.*\)$/, ''), xp: c.xp }))
      .filter(c => !DUO_HIDDEN.includes(c.title)).sort((x, y) => y.xp - x.xp);
    if (u.picture) await saveAvatar(`https:${u.picture}/large`, 'duolingo-avatar.png');
    const fresh = { username: saved.username, streak: s?.length ?? u.streak ?? 0, start: s?.startDate ?? null, end: s?.endDate ?? null, course, xp: u.totalXp ?? null, courses };
    fs.writeFileSync(DUO_FILE, JSON.stringify(fresh, null, 2) + '\n');
    return fresh;
  } catch (e) {
    console.warn(`  ! Duolingo indisponible (${e.message}), dernière valeur gardée`);
    return saved;
  }
}
// La ligne change d'étape à chaque clic : GitHub → Duolingo → Chess.com ; GitHub et Duolingo ont une carte au survol
function chessLine(c, gh, duo) {
  // Une seule valeur Chess.com : le meilleur classement en Puzzles (un record, qui ne baisse jamais)
  // [libellé, valeur, date du record (s), record précédent] : la page fête un record de moins de 7 jours
  const rec = k => [c.records?.[k]?.date ?? null, c.records?.[k]?.prev ?? null];
  const values = [['Puzzles', c.puzzles, ...rec('puzzles')]].filter(([, v]) => v);
  const chessHead = `<svg class="chess__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 19.5h10V21H7zM8.5 18c0-2.7 1.9-4.3 2.4-6.3-1.4.9-3 .9-4.1 1.8L5.5 11.8c1.4-2.6 3-4.8 5-6.3L10 3l2.5 1.4c3.6.6 5.6 4.2 5 13.6z" fill="currentColor"/></svg>
          <span class="chess__label">Last games</span>`;
  // GitHub d'abord quand on a un dernier push : c'est ce qu'on voit en arrivant, Chess.com vient au survol
  const ghHead = `<svg class="chess__icon chess__icon--gh" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg><span class="chess__label">Last push</span>`;
  const duoHead = `<img class="chess__icon chess__icon--duo" src="assets/icons/duolingo.png" alt="" width="15" height="15"><span class="chess__label">Duolingo</span>`;
  const first = gh ? 'github' : 'chess';
  const value = gh ? `<small>${esc(gh.repo)}</small> <b>recently</b>` : values.length ? `<small>${values[0][0]}</small> <b>${values[0][1]}</b>` : '';
  return `<span class="chess" data-chess="${c.username}" data-chess-values='${JSON.stringify(values)}' data-github='${JSON.stringify(gh)}' data-chess-card='${JSON.stringify({ rapid: c.rapid, blitz: c.blitz })}'${duo?.streak ? ` data-duolingo='${JSON.stringify(duo)}'` : ''}>
          <template class="chess__heads"><span data-kind="chess">${chessHead}</span><span data-kind="github">${ghHead}</span><span data-kind="duolingo">${duoHead}</span></template>
          <span class="chess__head" data-kind="${first}">${gh ? ghHead : chessHead}</span>
          <span class="chess__elo" aria-live="polite"><span class="chess__value">${value}</span></span>
        </span>`;
}

// Le Garage : un seul fil, du plus récent au plus ancien. Chaque entrée (src/garage/entries.json) est
// une note datée, ou un projet (« slug ») qui reprend sa carte de src/garage/cards.html et mène à l'étude de cas.
// Les entrées sans date vont en bas, sous « Earlier », dans l'ordre du fichier.
const GARAGE_DIR = path.join(SRC, 'garage');
function garageCards() {
  const cards = {};
  for (const m of read(path.join(GARAGE_DIR, 'cards.html')).matchAll(/<a class="card" href="([\w-]+)\.html">\s*(<div class="card__media[\s\S]*?)\n\s*<p class="card__caption">([\s\S]*?)<\/p>\s*<\/a>/g)) {
    const [, slug, media, caption] = m;
    // Image fixe de la carte, sinon son animation de survol (Micro-interactions n'a pas d'image fixe)
    const cover = (media.match(/<img(?![^>]*card__(?:hover|badge))[^>]*\ssrc="([^"]+)"/) || media.match(/data-gif="([^"]+)"/) || [])[1];
    // Animation de survol de la carte (GIF, ou sa version WebP / vidéo), pour l'aperçu du Garage
    const motion = (media.match(/data-gif="([^"]+)"/) || media.match(/data-src="([^"]+)"/) || [])[1] || '';
    cards[slug] = { media, cover, motion, caption: caption.replace(/<[^>]+>[^<]*<\/[^>]+>/g, '').replace(/<[^>]+>/g, '').trim() };
  }
  return cards;
}
function garageEntries() {
  const list = JSON.parse(read(path.join(GARAGE_DIR, 'entries.json')));
  const dated = list.filter(e => e.date).sort((x, y) => y.date.localeCompare(x.date));
  return [...dated, ...list.filter(e => !e.date)];
}
// Les projets, dans l'ordre des cartes (src/garage/cards.html : produit, puis visuel), avec leur entrée du Garage
function garageProjects() {
  const cards = garageCards();
  const bySlug = Object.fromEntries(garageEntries().filter(e => e.slug).map(e => [e.slug, e]));
  return Object.keys(cards).filter(slug => bySlug[slug]).map(slug => ({ ...bySlug[slug], card: cards[slug] }));
}
// Navigation entre projets (Précédent / Suivant) : dans l'ordre de la section Projects
function projectOrder() {
  return garageProjects().map(e => ({ slug: e.slug, cover: e.card.cover, caption: e.text || e.card.caption }));
}
// Trois sections : Projects (le produit), Backlog (ce qui a changé, daté, du plus récent au plus ancien), Brand work.
// Les projets tiennent sur une ligne (titre, quelques mots en gris) ; le Backlog garde sa date et sa phrase.
function garage() {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = d => (d && d.length > 7 ? `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]}` : '');
  // La feuille d'une entrée : le projet et la date, le titre, une phrase, puis les améliorations en lignes (le libellé à gauche),
  // et en pied le nombre de commits (et un lien vers la page, seulement si la note en donne un : « link »)
  const notes = [];
  // Les images d'une note : une rangée de petites figures, chacune avec sa légende ; « cls » ajoute une classe (une animation, par exemple)
  const figs = (list, cls = '') => `<span class="note__figs${cls ? ` ${cls}` : ''}">${list.map(f => `<span class="note__fig${f.cls ? ` ${f.cls}` : ''}"><img src="${f.src}" alt="${esc(f.alt || f.caption || '')}" loading="lazy">${f.caption ? `<small>${esc(f.caption)}</small>` : ''}</span>`).join('')}</span>`;
  const note = (e, id, href) => { const n = e.note; return `
    <dialog class="note" id="${id}" aria-labelledby="${id}-t">
      <article class="note__paper">
        <p class="note__meta">${esc(n.project || 'Podz')} · ${day(e.date)} ${e.date.slice(0, 4)}</p>
        <button class="note__close" type="button" aria-label="Close" data-note-close>Close</button>
        <h3 class="note__title" id="${id}-t">${esc(e.title)}</h3>
        ${n.intro ? `<p class="note__intro">${esc(n.intro)}</p>` : ''}
        ${n.figures ? figs(n.figures, 'note__hero') : ''}
        <dl class="note__rows">${n.items.map(([k, v, f]) => `
          <div><dt>${esc(k)}</dt><dd>${esc(v)}${f ? figs(f) : ''}</dd></div>`).join('')}
        </dl>
        <p class="note__foot"><span class="note__commits">${esc(n.commits || '')}</span>${href && n.link ? `<a href="${href}">${esc(n.link)} →</a>` : ''}</p>
      </article>
    </dialog>`; };
  const row = (e, card) => {
    // Le titre mène à la page du travail (le projet, ou la page modifiée) ; sans page, il reste du texte
    const href = e.href || (card ? `${e.slug}.html` : '');
    // Une entrée avec une note (« note ») ouvre une petite feuille au clic, la liste des améliorations (voir notes, site.js) ;
    // sans JavaScript, le lien mène toujours à la page
    const noteId = e.note ? `note-${e.date}-${e.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` : '';
    if (e.note) notes.push(note(e, noteId, href));
    const title = href ? `<a class="garage__title" href="${href}"${noteId ? ` data-note="${noteId}" aria-haspopup="dialog"` : ''}>${esc(e.title)}</a>` : `<span class="garage__title">${esc(e.title)}</span>`;
    // L'image n'est pas dans la liste : au survol de la ligne, elle apparaît à droite de la liste (voir site.js).
    // Pour un projet : sa couverture tout de suite, puis son animation (GIF, WebP ou vidéo) dès qu'elle est chargée.
    const peek = card ? e.media || card.cover : e.media || '';   // une entrée peut remplacer la couverture de sa carte (media)
    // Une entrée peut donner sa propre animation (« motion ») quand la carte n'en a pas
    const motion = (card && card.motion && card.motion !== peek ? card.motion : '') || e.motion || '';
    const attrs = `${peek ? ` data-peek="${peek}"` : ''}${motion ? ` data-peek-motion="${motion}"` : ''}`;
    // Un projet tient sur une ligne : le titre, puis quelques mots en gris (« short »)
    if (card) return `
        <li class="garage__entry garage__entry--line"${attrs}>
          <p class="garage__line">${title}<span class="garage__short">${esc(e.short || e.text || '')}</span></p>
        </li>`;
    // Une entrée du Backlog : le titre et sa date, la phrase dessous
    const meta = e.date ? `<time datetime="${e.date}">${day(e.date)}</time>` : '';
    return `
        <li class="garage__entry"${attrs}>
          <p class="garage__head">${title}<span class="garage__meta">${meta}</span></p>
          <p class="garage__text">${esc(e.text || '')}</p>
        </li>`;
  };
  const section = (name, rows, line) => `
      <h2 class="garage__month">${name}</h2>
      <ol class="garage__list${line ? ' garage__list--line' : ''}">${rows.join('')}
      </ol>`;
  const backlog = garageEntries().filter(e => e.date && !e.slug);
  // Le Backlog montre les plus récents ; le reste est dans la page, caché, et « View more » l'affiche (site.js)
  const SHOWN = 6;
  const rows = backlog.map((e, i) => { const r = row(e); return i < SHOWN ? r : r.replace('<li class="garage__entry"', '<li class="garage__entry" hidden'); });
  const more = backlog.length > SHOWN ? `
      <button class="garage__more" type="button" data-garage-more>… View more</button>` : '';
  // Le produit d'abord (Projects), puis ce qui change (Backlog), et le travail de marque en dernier (Brand work)
  const projects = garageProjects();
  const product = projects.filter(e => e.tag !== 'Brand'), brand = projects.filter(e => e.tag === 'Brand');
  return `<main class="garage">${section('Projects', product.map(e => row(e, e.card)), true)}${section('Backlog', rows)}${more}${section('Brand work', brand.map(e => row(e, e.card)), true)}${notes.join('')}
    </main>`;
}
const TITLES = { podz: 'Podz', microinteractions: 'Micro-interactions', xchange: 'XChange' };
function projectNav(order, slug, titleOf) {
  const i = order.findIndex(p => p.slug === slug);
  if (i < 0) return '';
  const prev = order[(i - 1 + order.length) % order.length], next = order[(i + 1) % order.length];
  const link = (p, dir) => `<a class="pnav__link pnav__link--${dir}" href="${p.slug}.html" data-${dir}>
          <img src="${p.cover}" alt="" loading="lazy">
          <span><small>${dir === 'prev' ? '← Previous' : 'Next →'}</small><b>${esc(titleOf(p.slug))}</b><em>${esc(p.caption)}</em></span>
        </a>`;
  return `
      <nav class="pnav" aria-label="Other projects">
        ${link(prev, 'prev')}
        ${link(next, 'next')}
      </nav>`;
}

// Navigation de gauche : un arbre à plat, une seule taille de texte, la hiérarchie par le gris.
// Le Garage porte tous les projets : l'arbre n'a plus que trois entrées. La page courante a aria-current="page".
function sidenav(current) {
  const cur = href => (href === `${current}.html` ? ' aria-current="page"' : '');
  return `<script>try { if (localStorage.getItem('side') === 'off') document.documentElement.classList.add('side-off'); } catch (e) {}</script>
  <nav class="side" aria-label="Site">
    <button class="side__toggle" aria-expanded="true" aria-controls="side-panel" aria-label="Hide navigation" title="Hide navigation"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M7.75 4v12" stroke="currentColor" stroke-width="1.3"/></svg></button>
    <div class="side__panel" id="side-panel">
      <ul class="side__tree">
      <li><a href="index.html"${cur('index.html')}>Garage</a></li>
      <li><a href="about.html"${cur('about.html')}>About</a></li>
      </ul>
    </div>
  </nav>
  <button class="side__menu" aria-expanded="false" aria-controls="side-panel">Menu</button>`;
}

function render(tpl, vars) {
  let html = tpl;
  // Les partials peuvent eux-mêmes contenir des variables
  for (let i = 0; i < 3; i++) html = html.replace(/\{\{>\s*([\w-]+)\s*\}\}/g, (_, n) => partials[n] ?? `<!-- partial ${n} manquant -->`);
  return html.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in vars ? vars[k] : m));
}

// <!-- meta {"title": "..."} --> en première ligne d'une page
function pageMeta(src) {
  const m = src.match(/^<!--\s*meta\s*(\{[\s\S]*?\})\s*-->\n?/);
  return m ? [JSON.parse(m[1]), src.slice(m[0].length)] : [{}, src];
}

// Mise en page d'une rangée d'images selon leur format dominant.
// layout "row" : une seule rangée à hauteur égale, chaque image prend une largeur proportionnelle à son format.
// Une image marquée "full" passe après, sur toute la largeur.
function gallery(images, layout) {
  // layout "labels" : des étiquettes de vêtement à peu près à leur taille réelle, posées côte à côte sur un fond gris
  if (layout === 'labels') return `\n        <div class="labels">\n          ${images.map(i => `<img src="assets/img/${i.id}" alt=""${i.w ? ` width="${i.w}" height="${i.h}"` : ''} loading="lazy">`).join('\n          ')}\n        </div>`;
  const full = images.filter(i => i.full).map(i => `\n        <img class="gallery-full" src="assets/img/${i.id}" alt=""${i.w ? ` width="${i.w}" height="${i.h}"` : ''} loading="lazy">`).join('');
  images = images.filter(i => !i.full);
  // layout "grid2" : 2 rangées de 2 sur toute la largeur. Dans chaque rangée, les deux images ont la même
  // hauteur et une largeur proportionnelle à leur format, donc rien n'est recadré
  if (layout === 'grid2' && images.length) {
    const rows = [];
    for (let k = 0; k < images.length; k += 2) rows.push(images.slice(k, k + 2));
    const html = rows.map(row => `<div class="gallery-2x2__row">${row.map(i => {
      const r = i.w && i.h ? i.w / i.h : 1;
      return `<img src="assets/img/${i.id}" alt="" style="--r:${r.toFixed(3)}" loading="lazy">`;
    }).join('')}</div>`).join('\n          ');
    return `\n        <div class="gallery-2x2">\n          ${html}\n        </div>${full}`;
  }
  if (layout === 'row' && images.length) {
    const imgs = images.map(i => {
      const r = i.w && i.h ? i.w / i.h : 1;
      return `<img src="assets/img/${i.id}" alt="" style="--r:${r.toFixed(3)}"${r > 1.3 ? ' data-wide' : ''} loading="lazy">`;
    }).join('\n          ');
    return `\n        <div class="gallery-row">\n          ${imgs}\n        </div>${full}`;
  }
  return galleryGrid(images) + full;
}
function galleryGrid(images) {
  if (!images.length) return '';
  const ratio = images.map(i => (i.w && i.h ? i.w / i.h : 1.5));
  const avg = ratio.reduce((a, b) => a + b, 0) / ratio.length;
  let cols = avg < 0.75 ? 4 : avg < 1.2 ? 3 : 2;
  cols = Math.min(cols, images.length);
  const imgs = images.map(i => `<img src="assets/img/${i.id}" alt=""${i.w ? ` width="${i.w}" height="${i.h}"` : ''} loading="lazy">`).join('\n          ');
  return `\n        <div class="gallery" style="--cols:${cols}">\n          ${imgs}\n        </div>`;
}

// Sachet transparent avec des stickers qui flottent dedans (composition Framer recréée).
// Chaque sticker a sa place, son angle et son rythme ; site.js les pousse avec le pointeur
const BAG_SLOTS = [
  { x: 32, y: 34, w: 54, r: -12 }, { x: 68, y: 42, w: 52, r: 9 },
  { x: 34, y: 70, w: 52, r: 7 }, { x: 68, y: 76, w: 48, r: -8 },
];
function bag(b) {
  if (!b) return '';
  const n = b.stickers.length;
  // Avec moins de stickers, ils sont plus grands et mieux répartis
  // Positions de départ ; site.js les resserre si un sticker dépasse du sachet
  const slots = n <= 2 ? [{ x: 40, y: 38, w: 72, r: -10 }, { x: 60, y: 70, w: 68, r: 8 }]
    : n === 3 ? [{ x: 36, y: 32, w: 60, r: -10 }, { x: 66, y: 50, w: 54, r: 9 }, { x: 42, y: 74, w: 58, r: 5 }]
    : BAG_SLOTS;
  const stickers = b.stickers.map((id, i) => {
    const sl = slots[i];
    return `<img class="bag__sticker" src="assets/img/${id}" alt="" style="--x:${sl.x}%;--y:${sl.y}%;--w:${sl.w}%;--r:${sl.r}deg;--d:${(i * -1.7).toFixed(1)}s">`;
  }).join('');
  return `\n        <div class="bag" data-bag><div class="bag__pouch">${stickers}<img class="bag__plastic" src="assets/img/${b.bag}" alt=""></div></div>`;
}

// Sachet posé par-dessus la grille (il reste visible pendant qu'on fait défiler les visuels) ;
// l'image "full" éventuelle passe après le tout
function bagOver(s) {
  const grid = gallery(s.images.filter(i => !i.full), s.layout);
  const full = gallery(s.images.filter(i => i.full), s.layout);
  return `\n        <div class="bag-over">${grid}\n          <div class="bag-over__layer">${bag(s.bag).replace('class="bag"', 'class="bag bag--over"')}</div>\n        </div>${full}`;
}

// layout "taped" : chaque visuel a un morceau de scotch (s.tape) posé sur son bord haut, son titre écrit dessus
// à la main ; les titres sont les textes de la section, dans l'ordre des images
function taped(s) {
  return `<div class="taped">${s.images.map((i, k) => `
          <figure class="taped__item">
            <img src="assets/img/${i.id}" alt="${esc(s.text[k] || '')}"${i.w ? ` width="${i.w}" height="${i.h}"` : ''} loading="lazy">
            <figcaption class="taped__tape" style="--r:${k % 2 ? 2.5 : -3}deg"><img src="assets/img/${s.tape}" alt=""><span>${esc(s.text[k] || '')}</span></figcaption>
          </figure>`).join('')}
        </div>`;
}

function projectSections(p) {
  // En-tête sur mesure d'un projet s'il existe (partials/hero-<slug>.html), avant les sections
  // puis les infos du projet en pilules (_overrides.json → tags)
  const tags = p.tags ? `
      <ul class="tags">${p.tags.map(([k, v]) => `<li><span>${esc(k)}</span>${esc(v)}</li>`).join('')}</ul>` : '';
  return (partials[`hero-${p.slug}`] || '') + tags + p.sections.map(s => `
      <section class="section">
        <h2>${esc(s.title)}</h2>
        ${s.layout === 'taped' ? taped(s) : s.text.map(t => `<p>${esc(t)}</p>`).join('\n        ') + (s.bagOver ? bagOver(s) : gallery(s.images, s.layout) + bag(s.bag))}
      </section>`).join('\n') + (p.wall ? `
      <section class="wall" aria-label="Logos">
        ${[0, 1, 2, 3].map(c => `<div class="wall__col"><div class="wall__track">${
          [...p.wall.slice(c * 3), ...p.wall.slice(0, c * 3)].concat([...p.wall.slice(c * 3), ...p.wall.slice(0, c * 3)])
            .map(id => `<img src="assets/img/${id}" alt="">`).join('')}</div></div>`).join('\n        ')}
      </section>` : '');
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, f.name), b = path.join(to, f.name);
    if (f.isDirectory()) copyDir(a, b);
    else if (!fs.existsSync(b) || fs.statSync(a).mtimeMs > fs.statSync(b).mtimeMs) fs.copyFileSync(a, b);
  }
}

async function downloadMissing(ids) {
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const missing = [...ids].filter(id => !fs.existsSync(path.join(IMG_DIR, id))
    && !fs.existsSync(path.join(SRC, 'originals', id)));
  for (const id of missing) {
    const url = `https://framerusercontent.com/images/${id}${id.endsWith('.gif') ? '' : '?scale-down-to=1600'}`;
    const res = await fetch(url);
    if (!res.ok) { console.warn(`  ! ${id} : ${res.status}`); continue; }
    fs.writeFileSync(path.join(IMG_DIR, id), Buffer.from(await res.arrayBuffer()));
  }
  return missing.length;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const written = [];

  const chess = chessLine(await chessData(), await githubData(), await duolingoData());
  const order = projectOrder();
  const titles = Object.fromEntries(fs.readdirSync(path.join(SRC, 'projects')).filter(f => /^[a-z].*\.json$/.test(f))
    .map(f => { const p = JSON.parse(read(path.join(SRC, 'projects', f))); return [p.slug, p.title]; }));
  const titleOf = slug => titles[slug] || TITLES[slug] || slug;
  const garageHtml = garage();
  const navVars = slug => ({ projectNav: projectNav(order, slug, titleOf), sidenav: sidenav(slug), garage: garageHtml });

  // Pages
  const template = read(path.join(SRC, 'templates', 'project.html'));
  for (const f of fs.readdirSync(path.join(SRC, 'pages')).filter(f => f.endsWith('.html'))) {
    if (PROD && TEST_ONLY_PAGES.includes(f)) continue;
    const [meta, body] = pageMeta(read(path.join(SRC, 'pages', f)));
    fs.writeFileSync(path.join(OUT, f), clean(render(body, { ...globals, pagePath: f === 'index.html' ? '' : f, chessLine: meta.chess ? chess : '', ...navVars(path.basename(f, '.html')), ...meta, ogTitle: meta.ogTitle || meta.title })));
    written.push(f);
  }

  // Études de cas
  const overrides = JSON.parse(read(path.join(SRC, 'projects', '_overrides.json')));
  for (const f of fs.readdirSync(path.join(SRC, 'projects')).filter(f => /^[a-z].*\.json$/.test(f))) {
    const p = { ...JSON.parse(read(path.join(SRC, 'projects', f))), ...overrides[path.basename(f, '.json')] };
    const html = render(template, {
      ...globals,
      title: `${esc(p.title)} — Maxence Prioux`,
      ogTitle: `${esc(p.title)} — Maxence Prioux`,
      name: esc(p.title),
      description: esc(p.sections[0]?.text[0] || globals.description),
      sections: projectSections(p),
      pagePath: `${p.slug}.html`,
      ...navVars(p.slug),
    });
    fs.writeFileSync(path.join(OUT, `${p.slug}.html`), clean(html));
    written.push(`${p.slug}.html`);
  }

  // Images : toutes celles citées dans les pages, les données et le JS
  const ids = new Set();
  const scan = txt => (txt.match(/\b[A-Za-z0-9]{16,40}\.(?:png|jpe?g|gif|webp)\b/g) || []).forEach(id => ids.add(id));
  written.forEach(f => scan(read(path.join(OUT, f))));
  fs.readdirSync(path.join(SRC, 'static', 'js')).forEach(f => scan(read(path.join(SRC, 'static', 'js', f))));
  fs.readdirSync(path.join(SRC, 'pages')).forEach(f => scan(read(path.join(SRC, 'pages', f))));
  const fetched = await downloadMissing(ids);

  copyDir(path.join(SRC, 'static'), OUT);
  console.log(`${written.length} pages générées, ${ids.size} images (${fetched} téléchargées) → ${path.basename(OUT)}/`);
}

main().catch(e => { console.error(e); process.exit(1); });
