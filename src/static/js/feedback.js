// Feedback : la conversation avec l'agent qui recueille l'avis d'un recruteur sur le portfolio.
// Les réponses arrivent du Worker (worker/src/index.js) en flux SSE ({"t": texte}, puis {"done": true}) et s'affichent mot à mot.
// Sans adresse de Worker (data-endpoint vide), la page répond avec des textes écrits d'avance : pratique pour tester en local.
// La conversation est gardée dans sessionStorage : un rechargement ne la perd pas, un nouvel onglet en commence une autre.
(() => {
  const root = document.querySelector('.fb');
  if (!root) return;
  const thread = root.querySelector('.fb__thread');
  const form = root.querySelector('.fb__dock');
  const input = root.querySelector('.fb__input');
  const send = root.querySelector('.fb__send');
  const chips = root.querySelector('.fb__chips');
  const endpoint = root.dataset.endpoint.trim();
  const MAX_TURNS = 12;

  const GREETING = "Hi, I'm here on Maxence's behalf. You've looked through his portfolio: what did you think? First impressions, a project that stood out, something that felt missing. Anything you say goes straight to him.";
  const STARTERS = ['Here is my first impression', 'One project stood out', 'Something felt missing'];
  const SCRIPTED = [
    "Thanks, that's useful. This reply is written in advance: the page has no agent connected yet, so nothing you type here is sent anywhere.\n\nOnce the Worker is deployed, a real agent answers here, asks a follow-up question or two, and saves the conversation for Maxence.",
    "Noted. Still a scripted reply: each message gets the next one in the list, so you can check the layout, the word-by-word reveal and the stop button.",
    "That's everything for the test. Reload the page in a new tab to start over.",
  ];

  const store = (k, v) => { try { v === undefined ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const load = k => { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } };
  const id = load('fb-id') || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
  store('fb-id', id);
  let messages = load('fb-msgs') || [];
  let busy = null;      // AbortController de la réponse en cours

  // Le fil
  const userRow = text => {
    const li = document.createElement('li');
    li.className = 'fb__msg fb__msg--user';
    const p = document.createElement('p'); p.textContent = text;
    li.append(p); thread.append(li);
  };
  const agentRow = () => {
    const li = document.createElement('li');
    li.className = 'fb__msg fb__msg--agent';
    li.innerHTML = '<span class="fb__slot" aria-hidden="true"></span><div class="fb__text"></div>';
    thread.append(li);
    return li;
  };

  // L'orbe : un seul, vivant, qui se tient à côté de la dernière réponse de l'agent. Quand le visiteur écrit, il descend
  // jusqu'à la réponse suivante (un léger rebond, il se contracte en chemin) ; il tourne vite quand il réfléchit,
  // pulse à chaque morceau de texte qui arrive, et respire lentement au repos
  const orb = document.createElement('div');
  orb.className = 'fb__orb'; orb.setAttribute('aria-hidden', 'true');
  orb.innerHTML = '<div class="fb__orb-core"><i></i><i></i><i></i><b></b></div>';
  root.append(orb);
  const core = orb.firstElementChild, layers = [...core.querySelectorAll('i')];
  // Le grain, dessiné pixel par pixel à la densité de l'écran : un SVG de bruit est rendu en basse définition par Safari puis
  // agrandi, ce qui donnait des nuages flous. Ici chaque grain fait un pixel réel, fin et net
  {
    const d = Math.min(3, Math.ceil(devicePixelRatio || 1)), n = 48 * d, cv = document.createElement('canvas');
    cv.width = cv.height = n;
    const cx = cv.getContext('2d'), img = cx.createImageData(n, n);
    for (let i = 0; i < img.data.length; i += 4) { const v = 128 + (Math.random() - .5) * 90; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
    cx.putImageData(img, 0, 0);
    layers[2].style.background = `url(${cv.toDataURL()}) 0 0 / 48px 48px`;
  }
  let slot = null, mood = 'idle', pulse = 0, at = null;
  const lastSlot = () => [...thread.querySelectorAll('.fb__slot')].at(-1) || null;
  const place = animate => {
    if (!slot) return;
    const r = slot.getBoundingClientRect(), o = root.getBoundingClientRect();
    const x = r.left - o.left, y = r.top - o.top;
    if (animate && at && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const dx = at.x - x, dy = at.y - y;
      orb.animate([
        { translate: `${dx}px ${dy}px`, scale: 1 },
        { translate: `${dx * .35}px ${dy * .35}px`, scale: .78, offset: .5 },
        { translate: '0 0', scale: 1 },
      ], { duration: 720, easing: 'cubic-bezier(.3, 1.25, .45, 1)' });
    }
    orb.style.left = x + 'px'; orb.style.top = y + 'px';
    at = { x, y };
  };
  new ResizeObserver(() => place(false)).observe(thread);
  thread.addEventListener('animationend', e => { if (e.target.classList.contains('fb__msg')) place(false); });   // la rangée a fini de glisser : sa vraie place
  addEventListener('resize', () => place(false));
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const ang = [0, 140, 260], dir = [1, -1.3, .8];
    // Du bruit doux : trois sinus aux fréquences sans rapport entre elles et aux phases tirées au hasard, pour que la lumière
    // ne repasse jamais par le même chemin. Un reflet secondaire s'allume à des moments tirés au sort
    const R = Math.random, noise = () => { const f = [.23 + R() * .1, .61 + R() * .2, 1.37 + R() * .3], p = f.map(() => R() * 7); return t => (Math.sin(t * f[0] + p[0]) + .6 * Math.sin(t * f[1] + p[1]) + .3 * Math.sin(t * f[2] + p[2])) / 1.9; };
    const nx = noise(), ny = noise(), na = noise(), nw = noise(), nh = noise(), sp = layers.map(noise);
    const shine = core.querySelector('b');
    // Les taches du métal, redessinées à chaque image : elles tournent autour du centre, les claires suivent l'éclat principal
    // et les sombres s'en écartent (follow), et chacune gonfle ou s'aplatit à son rythme. [x, y, largeur, hauteur, couleur, alpha, follow]
    const BLOBS = [
      [[28, 30, 34, 26, '255,255,255', 1, 1], [72, 26, 22, 30, '233,233,233', 1, .6], [64, 70, 30, 22, '53,53,53', 1, -.8], [30, 74, 18, 24, '242,242,242', 1, .4], [48, 50, 26, 18, '90,90,90', 1, -.5]],
      [[66, 44, 20, 14, '255,255,255', .9, 1.2], [36, 56, 14, 22, '0,0,0', .4, -1], [54, 82, 24, 16, '255,255,255', .7, .8], [22, 40, 16, 12, '0,0,0', .3, -.7]],
    ].map(l => l.map(b => ({ b, w: noise(), h: noise(), x: noise(), y: noise() })));
    const paint = (k, dx, dy, t) => {
      const a = ang[k] * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
      layers[k].style.background = BLOBS[k].map(({ b: [x, y, w, h, col, al, f], ...n }) => {
        const px = 50 + (x - 50) * c - (y - 50) * sn + f * dx * 1.3 + 4 * n.x(t), py = 50 + (x - 50) * sn + (y - 50) * c + f * dy * 1.3 + 4 * n.y(t);
        return `radial-gradient(ellipse ${(w * (1 + .4 * n.w(t))).toFixed(1)}% ${(h * (1 + .4 * n.h(t))).toFixed(1)}% at ${px.toFixed(1)}% ${py.toFixed(1)}%, rgba(${col},${al}), rgba(${col},0))`;
      }).join(', ') + (k === 0 ? ', #9d9d9d' : '');
    };
    // Le contour : huit rayons de coin (border-radius) qui ondulent chacun à leur rythme, le tout s'étirant un peu vers
    // l'éclat principal ; une goutte de métal plutôt qu'un cercle parfait, plus agitée quand l'agent réfléchit
    const rad = Array.from({ length: 8 }, noise);
    let wob = .8;   // l'ondulation de fond reste sous le plafond de 3 % : la poussée de la lumière s'y voit encore
    // La lumière ne glisse plus en continu : elle file d'un point à un autre (un ressort vif), puis se pose. La goutte
    // s'étire dans le sens où elle file, en proportion de sa vitesse, et un second ressort, raide, la ramène vite au rond
    // dès que la lumière s'arrête
    let L = { x: 30, y: 26, vx: 0, vy: 0, tx: 30, ty: 26 }, B = { x: 0, y: 0, vx: 0, vy: 0 }, nextDart = .8;
    let glint = 0, gx = 70, gy = 74, gw = 14, gh = 10, nextGlint = 1 + R() * 2;
    let spd = .3, last = performance.now();
    const t0 = last;
    const tick = now => {
      const dt = Math.min(.05, (now - last) / 1000), t = (now - t0) / 1000; last = now;
      const want = mood === 'thinking' ? 3 : mood === 'speaking' ? 1.3 : .3;
      spd += (want - spd) * (1 - Math.exp(-dt * 2.5));
      layers.forEach((l, i) => { ang[i] += dir[i] * spd * 50 * dt * (1 + .7 * sp[i](t)); if (i === 2) l.style.rotate = ang[i].toFixed(1) + 'deg'; });
      if (t > nextGlint) { glint = .6 + R() * .4; const a = R() * Math.PI * 2, r = 8 + R() * 12;   /* loin du bord : collé au bord, le reflet traçait un liseré blanc */ gx = 50 + Math.cos(a) * r; gy = 50 + Math.sin(a) * r; gw = 8 + R() * 10; gh = 6 + R() * 8; nextGlint = t + (mood === 'thinking' ? .4 + R() * .8 : 1.5 + R() * 3); }
      glint *= Math.exp(-dt * 3.5);
      if (t > nextDart) {
        L.tx = 34 + (R() * 2 - 1) * 10; L.ty = 30 + (R() * 2 - 1) * 9;   // assez loin du bord pour ne jamais l'éclairer en liseré
        nextDart = t + (mood === 'thinking' ? .35 + R() * .5 : mood === 'speaking' ? .8 + R() * 1.2 : 1.4 + R() * 2.2);
      }
      L.vx += (90 * (L.tx - L.x) - 16 * L.vx) * dt; L.vy += (90 * (L.ty - L.y) - 16 * L.vy) * dt;
      L.x += L.vx * dt; L.y += L.vy * dt;
      const ex = Math.max(-1, Math.min(1, L.vx / 45)), ey = Math.max(-1, Math.min(1, L.vy / 45));
      B.vx += (320 * (ex - B.x) - 24 * B.vx) * dt; B.vy += (320 * (ey - B.y) - 24 * B.vy) * dt;
      B.x += B.vx * dt; B.y += B.vy * dt;
      const hx = L.x + 2 * nx(t), hy = L.y + 2 * ny(t);
      paint(0, hx - 30, hy - 26, t); paint(1, hx - 30, hy - 26, t);
      wob += ((mood === 'thinking' ? 1.5 : mood === 'speaking' ? 1 : .8) - wob) * (1 - Math.exp(-dt * 2));
      const lx = B.x, ly = B.y;   // -1 … 1 : où file la lumière, et à quelle vitesse
      // ordre CSS : haut-gauche, haut-droit, bas-droit, bas-gauche (horizontaux) / mêmes coins (verticaux) ;
      // un coin plus rond du côté de la lumière gonfle la goutte vers elle
      const lean = [-lx - ly, lx - ly, lx + ly, -lx + ly, -lx - ly, lx - ly, lx + ly, -lx + ly];
      const r = rad.map((n, i) => (50 + Math.max(-3, Math.min(3, wob * n(t) + 2.5 * lean[i]))).toFixed(1) + '%');
      const radius = `${r.slice(0, 4).join(' ')} / ${r.slice(4).join(' ')}`;
      core.style.borderRadius = radius;
      core.style.clipPath = `inset(0 round ${radius})`;
      shine.style.setProperty('--hx', hx.toFixed(1) + '%');
      shine.style.setProperty('--hy', hy.toFixed(1) + '%');
      shine.style.setProperty('--hw', (26 + 9 * nw(t)).toFixed(1) + '%');
      shine.style.setProperty('--hh', (20 + 8 * nh(t)).toFixed(1) + '%');
      shine.style.setProperty('--ha', (.8 + .18 * na(t)).toFixed(2));
      shine.style.setProperty('--gx', gx.toFixed(1) + '%'); shine.style.setProperty('--gy', gy.toFixed(1) + '%');
      shine.style.setProperty('--gw', gw.toFixed(1) + '%'); shine.style.setProperty('--gh', gh.toFixed(1) + '%');
      shine.style.setProperty('--ga', glint.toFixed(2));
      pulse *= Math.exp(-dt * 5);
      const breathe = mood === 'thinking' ? .06 * Math.sin(t * 5.5) : .025 * Math.sin(t * 1.5);
      // plus de respiration en taille : en échelle elle floutait l'orbe sous Safari, en taille elle sautait de pixel en pixel ; la lumière suffit à le faire vivre
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  // Écrit du texte dans une réponse : un paragraphe par ligne vide, chaque mot dans un span qui apparaît en fondu.
  // Le dernier mot et les espaces qui le précèdent attendent la suite (un mot ou un saut de paragraphe peut être coupé entre deux morceaux)
  const writer = box => {
    let p = null, pending = '';
    const emit = text => {
      for (const tok of text.split(/(\s+)/)) {
        if (!tok) continue;
        if (/^\s+$/.test(tok)) { if (/\n\s*\n/.test(tok)) p = null; else if (p) p.append(' '); continue; }
        if (!p) { p = document.createElement('p'); box.append(p); }
        const s = document.createElement('span'); s.className = 'fb__w'; s.textContent = tok; p.append(s);
      }
    };
    return {
      push: t => { pending += t; const k = pending.search(/\s+\S*$/); if (k > 0) { emit(pending.slice(0, k)); pending = pending.slice(k); } },
      end: () => { emit(pending); pending = ''; },
    };
  };
  const plain = (box, text) => { const w = writer(box); w.push(text); w.end(); };

  // Les échanges anciens se replient : seuls les deux derniers restent ouverts, le reste tient dans une pastille en haut du fil
  // (« 6 earlier messages ») qui le rouvre d'un toucher. Le repli s'anime : chaque rangée se referme en hauteur (son écart
  // compris) en s'effaçant, et la suite du fil remonte d'elle-même, sans défilement de la page
  const KEEP = 4, still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const EASE = 'cubic-bezier(.2, .7, .2, 1)';
  // Pendant qu'une rangée se replie, l'orbe suit sa place à chaque image (le fil ne change pas forcément de taille)
  let trackUntil = 0;
  const track = ms => {
    const go = !trackUntil || performance.now() > trackUntil;
    trackUntil = Math.max(trackUntil, performance.now() + ms);
    if (!go) return;
    const step = () => { place(false); if (performance.now() < trackUntil) requestAnimationFrame(step); else trackUntil = 0; };
    requestAnimationFrame(step);
  };
  // Une rangée qui se ferme ou s'ouvre ; delay pour l'échelonner avec ses voisines (elle garde son état de départ en attendant)
  const shut = (row, open, delay = 0) => {
    if (still()) return;
    const gap = parseFloat(getComputedStyle(thread).rowGap) || 0, h = row.offsetHeight || row.scrollHeight;
    const o = open ? 1 : parseFloat(row.style.opacity || 1);   // pâlie par le geste : elle part de là
    const a = { height: h + 'px', opacity: o, marginBottom: '0px' }, b = { height: '0px', opacity: 0, marginBottom: -gap + 'px' };
    row.style.overflow = 'hidden'; track(600 + delay);
    const an = row.animate(open ? [b, a] : [a, b], { duration: 420, delay, easing: EASE, fill: 'both' });
    an.finished.then(() => {
      if (!open) row.classList.add('fb__msg--folded');   // refermée : elle quitte le fil, sans retour à sa hauteur entre-temps
      an.cancel(); row.style.overflow = ''; row.style.opacity = ''; row.style.transition = ''; place(false);
    }, () => {});
  };
  const STEP = 60;   // l'écart entre deux rangées qui partent ou reviennent
  // Rouvert, le fil se replie quand on tire au-delà du dernier message. Le geste a de la résistance : arrivé au bout, il faut
  // continuer de tirer. Le fil remonte un peu comme un élastique et les anciens messages pâlissent à mesure, pour qu'on comprenne
  // ce qui va se passer ; relâché avant le seuil, tout revient en place ; au seuil, ils se replient
  let reopened = false, pull = 0, relax = null;
  const atEnd = () => innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
  const PULL = 260;   // la distance de geste à fournir au-delà du bout
  const stretch = back => {
    const rows = [...thread.querySelectorAll('.fb__msg')].slice(0, -KEEP), k = 1 - Math.pow(1 - pull, 2), y = -36 * k + 'px';
    const tr = back ? 'translate .45s cubic-bezier(.2, .7, .2, 1), opacity .45s' : 'none';
    for (const el of [thread, orb]) { el.style.transition = tr; el.style.translate = pull ? `0 ${y}` : ''; }
    rows.forEach(r => { r.style.transition = tr; r.style.opacity = pull ? (1 - .65 * k).toFixed(3) : ''; });
  };
  const tug = (d, finger) => {
    if (!reopened || !atEnd() || still()) { if (reopened && still() && atEnd() && d > 0) fold(); return; }
    pull = Math.max(0, Math.min(1, pull + d / PULL));
    clearTimeout(relax);
    if (pull >= 1) {
      // Au seuil : le fil se repose d'abord (vite), puis les anciens messages se replient, à partir de leur pâleur.
      // Jamais les deux en sens contraire en même temps
      pull = 0; reopened = false;
      for (const el of [thread, orb]) { el.style.transition = 'translate .22s cubic-bezier(.2, .7, .2, 1)'; el.style.translate = ''; }
      setTimeout(fold, 180); return;
    }
    stretch(false);
    if (!finger) relax = setTimeout(() => { pull = 0; stretch(true); }, 160);   // la molette s'arrête : il revient (au doigt, au lever)
  };
  addEventListener('wheel', e => { if (e.deltaY > 0) tug(e.deltaMode ? e.deltaY * 16 : e.deltaY); }, { passive: true });
  let touchY = null;
  addEventListener('touchstart', e => { touchY = e.touches[0].clientY; }, { passive: true });
  addEventListener('touchmove', e => { if (touchY === null) return; const y = e.touches[0].clientY; tug(touchY - y, true); touchY = y; }, { passive: true });
  addEventListener('touchend', () => { touchY = null; if (pull) { pull = 0; stretch(true); } }, { passive: true });
  const fold = () => {
    reopened = false;
    const rows = [...thread.querySelectorAll('.fb__msg')];
    const old = rows.length - KEEP >= 3 ? rows.slice(0, rows.length - KEEP) : [];
    // Elles partent à rebours : la plus proche de la conversation d'abord, l'accueil en dernier, 60 ms d'écart
    const going = old.filter(r => !r.classList.contains('fb__msg--folded')).reverse();
    rows.forEach(r => { if (!old.includes(r)) r.classList.remove('fb__msg--folded'); });
    going.forEach((r, i) => still() ? r.classList.add('fb__msg--folded') : shut(r, false, i * STEP));
    const last = Math.max(0, going.length - 1) * STEP;   // la pastille s'ouvre quand l'accueil s'en va, à sa place
    let more = thread.querySelector('.fb__more');
    if (!old.length) { more?.remove(); return; }
    if (!more) {
      more = document.createElement('li'); more.className = 'fb__more';
      more.innerHTML = '<button type="button" class="fb__chip"></button>';
      more.firstChild.addEventListener('click', () => {
        const back = [...thread.querySelectorAll('.fb__msg--folded')];
        more.style.overflow = 'hidden';
        const close = still() ? null : more.animate([{ height: more.offsetHeight + 'px', opacity: 1 }, { height: '0px', opacity: 0, marginBottom: -(parseFloat(getComputedStyle(thread).rowGap) || 0) + 'px' }], { duration: 300, easing: EASE });
        // Elles reviennent dans l'ordre de lecture, l'accueil d'abord, pendant que la pastille se referme à sa place
        back.forEach((r, i) => { r.classList.remove('fb__msg--folded'); r.style.animation = 'none'; shut(r, true, i * STEP); });
        (close ? close.finished : Promise.resolve()).then(() => more.remove(), () => {});
        reopened = true;
      });
      thread.prepend(more);
      if (!still()) { more.style.overflow = 'hidden'; more.animate([{ height: '0px', opacity: 0, marginBottom: -(parseFloat(getComputedStyle(thread).rowGap) || 0) + 'px' }, { height: more.offsetHeight + 'px', opacity: 1, marginBottom: '0px' }], { duration: 420, delay: last, easing: EASE, fill: 'backwards' }).finished.then(() => { more.style.overflow = ''; }, () => {}); }
    }
    more.firstChild.textContent = `${old.length} earlier messages`;
  };

  const setChips = list => {
    chips.replaceChildren(...list.map(t => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'fb__chip'; b.textContent = t;
      b.addEventListener('click', () => ask(t));
      return b;
    }));
  };
  const turns = () => messages.filter(m => m.role === 'user').length;
  const refresh = () => {
    const done = turns() >= MAX_TURNS;
    input.disabled = done && !busy;
    if (done) input.placeholder = 'Thanks, that is all this page can take.';
    send.disabled = !busy && (done || !input.value.trim());
    send.setAttribute('aria-label', busy ? 'Stop' : 'Send');
    root.classList.toggle('is-busy', !!busy);
  };

  // Une réponse : du Worker, ou écrite d'avance
  async function* fromWorker(signal) {
    const res = await fetch(endpoint, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, messages }),
    });
    if (!res.ok || !res.body) throw new Error(res.status === 429 ? 'busy' : 'down');
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) > -1) {
        const line = buf.slice(0, i).split('\n').find(l => l.startsWith('data: '));
        buf = buf.slice(i + 2);
        if (!line) continue;
        const ev = JSON.parse(line.slice(6));
        if (ev.error) throw new Error(ev.error);
        if (ev.done) return;
        if (ev.t) yield ev.t;
      }
    }
  }
  async function* scripted(signal) {
    const text = SCRIPTED[Math.min(turns() - 1, SCRIPTED.length - 1)];
    await new Promise(r => setTimeout(r, 700));
    for (const tok of text.split(/(?<=\s)/)) {
      if (signal.aborted) return;
      yield tok;
      await new Promise(r => setTimeout(r, 28 + Math.random() * 40));
    }
  }

  async function ask(text) {
    text = text.trim();
    if (!text || busy || turns() >= MAX_TURNS) return;
    setChips([]);
    messages.push({ role: 'user', content: text });
    store('fb-msgs', messages);
    userRow(text);
    input.value = ''; grow();
    const row = agentRow(), box = row.querySelector('.fb__text');
    row.classList.add('fb__msg--busy');
    box.innerHTML = '<span class="fb__sr">Writing</span>';
    fold();   // le repli anime, l'orbe suit sa place pendant ce temps (ResizeObserver du fil)
    slot = row.querySelector('.fb__slot'); place(true); mood = 'thinking';
    busy = new AbortController(); refresh();
    let reply = '', w = null;
    try {
      for await (const t of (endpoint ? fromWorker : scripted)(busy.signal)) {
        if (!w) { box.replaceChildren(); w = writer(box); mood = 'speaking'; }
        reply += t; w.push(t); pulse = Math.min(1, pulse + .3);
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        row.classList.add('fb__msg--error');
        if (!reply) { box.replaceChildren(); plain(box, e.message === 'busy' ? 'Too many messages right now. Try again in a minute.' : "The agent can't answer right now. Try again in a moment."); }
      }
    }
    w?.end();
    if (!reply && !row.classList.contains('fb__msg--error')) { row.remove(); slot = lastSlot(); place(true); }
    row.classList.remove('fb__msg--busy');
    mood = 'idle';
    // La réponse, même coupée par le bouton stop, reste dans la conversation ; une réponse en erreur n'y entre pas
    if (reply) { messages.push({ role: 'assistant', content: reply.trim() }); store('fb-msgs', messages); }
    else messages.pop() && store('fb-msgs', messages);
    busy = null; refresh();
    input.focus();
  }

  // Le champ grandit avec le texte ; Entrée envoie, Maj+Entrée revient à la ligne
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 160) + 'px'; };
  input.addEventListener('input', () => { grow(); refresh(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(input.value); }
  });
  form.addEventListener('submit', e => { e.preventDefault(); busy ? busy.abort() : ask(input.value); });

  // Au chargement : le mot d'accueil, puis la conversation gardée ou les suggestions
  plain(agentRow().querySelector('.fb__text'), GREETING);
  for (const m of messages) m.role === 'user' ? userRow(m.content) : plain(agentRow().querySelector('.fb__text'), m.content);
  if (!messages.length) setChips(STARTERS);
  if (messages.length && messages.at(-1).role === 'user') { messages.pop(); store('fb-msgs', messages); thread.lastElementChild.remove(); }
  fold();
  slot = lastSlot(); place(false);
  refresh();
  if (matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true });
})();
