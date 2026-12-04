const stage = document.querySelector("#stage");
const motion = matchMedia("(prefers-reduced-motion: reduce)");

function fromTemplate(id) {
  return document.querySelector(id).content.firstElementChild.cloneNode(true);
}

function captions() {
  const panel = fromTemplate("#caption-template");
  const viewport = panel.querySelector(".caption__viewport");
  const track = panel.querySelector(".caption__track");
  const staticText = panel.querySelector(".caption__static");
  stage.append(panel);

  let latestState;
  let lastSequence;
  let draft;
  let offset = 0;
  let frame = 0;
  let previousTime = 0;

  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    previousTime = 0;
    lastSequence = undefined;
    draft = undefined;
    offset = 0;
    track.replaceChildren();
    track.style.transform = "";
    panel.hidden = true;
  }

  function discardFirst() {
    const next = track.firstElementChild.nextElementSibling;
    if (next) offset += next.offsetLeft;
    track.firstElementChild.remove();
  }

  function requestScroll() {
    if (!frame) frame = requestAnimationFrame(scroll);
  }

  function scroll(time) {
    frame = 0;
    const seconds = previousTime ? Math.min((time - previousTime) / 1000, .064) : 0;
    previousTime = time;

    const pendingWidth = track.offsetWidth + offset;
    const acceleration = Math.min(1.7, Math.max((pendingWidth / viewport.clientWidth - 1) * .35, 0));
    const speed = viewport.clientHeight * 1.24 * (1 + acceleration);
    const draftOverflow = draft ? Math.max(0, draft.offsetWidth - viewport.clientWidth * .95) : 0;
    const stop = draft ? -draft.offsetLeft - draftOverflow : -Infinity;
    offset = Math.max(stop, offset - seconds * speed);

    while (track.firstElementChild && track.firstElementChild !== draft
      && offset + track.firstElementChild.offsetWidth < 0) {
      discardFirst();
    }

    if (!track.childElementCount) {
      offset = 0;
      previousTime = 0;
      panel.hidden = true;
      return;
    }

    track.style.transform = `translate3d(${offset}px, 0, 0)`;
    if (offset > stop) {
      requestScroll();
    } else {
      previousTime = 0;
    }
  }

  function appendPhrase(text, className = "") {
    const phrase = document.createElement("span");
    phrase.className = className;
    phrase.textContent = text;
    track.append(phrase);
    return phrase;
  }

  function update(state) {
    latestState = state;
    if (!state?.visible || (!state.text && !state.partial)) {
      reset();
      return;
    }

    if (motion.matches) {
      staticText.textContent = [state.text, state.partial].filter(Boolean).join(" ");
      panel.hidden = false;
      return;
    }

    if (state.sequence !== lastSequence) {
      lastSequence = state.sequence;
      if (state.text) {
        const phrase = draft || appendPhrase(state.text);
        phrase.textContent = state.text;
        phrase.classList.remove("caption__draft");
        draft = undefined;
      }
    }

    if (state.partial) {
      draft ||= appendPhrase(state.partial, "caption__draft");
      if (draft.textContent !== state.partial) draft.textContent = state.partial;
    } else if (draft) {
      draft.remove();
      draft = undefined;
    }

    if (!track.childElementCount) {
      panel.hidden = true;
      return;
    }

    panel.hidden = false;
    while (track.childElementCount > 24) discardFirst();
    requestScroll();
  }

  motion.addEventListener("change", () => {
    reset();
    update(latestState);
  });

  return state => update(state.caption);
}

function renderNominee(nominee, index) {
  const card = fromTemplate("#nominee-template");
  card.style.setProperty("--nominee-index", index);
  card.querySelector(".nominee__name").textContent = nominee.name;
  const role = card.querySelector(".nominee__role");
  role.textContent = nominee.role;
  role.hidden = !nominee.role;

  const initials = card.querySelector(".nominee__initials");
  initials.textContent = nominee.name.split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("");
  const photo = card.querySelector(".nominee__photo");
  if (nominee.photo) {
    photo.addEventListener("error", () => { photo.hidden = true; }, { once: true });
    photo.src = nominee.photo;
    photo.hidden = false;
  }

  const details = card.querySelector(".nominee__details");
  for (const { label, text } of nominee.details ?? []) {
    const row = document.createElement("div");
    row.className = "nominee__detail";
    const title = document.createElement("dt");
    title.textContent = label;
    title.hidden = !label;
    const value = document.createElement("dd");
    value.textContent = text;
    value.hidden = !text;
    row.append(title, " ", value);
    details.append(row);
  }
  details.hidden = !details.childElementCount;
  return card;
}

function fitNominee(card) {
  const details = card.querySelector(".nominee__details");
  const more = card.querySelector(".nominee__more");
  const rows = [...details.children];
  card.style.removeProperty("--nominee-density");
  card.style.removeProperty("--nominee-detail-lines");
  card.classList.remove("nominee--compact");
  more.hidden = true;
  rows.forEach(row => { row.hidden = false; });
  const fits = () => card.scrollHeight <= card.clientHeight + 1;
  if (fits()) return;

  let low = .73;
  card.style.setProperty("--nominee-density", low);
  if (!fits()) {
    // Keep the name and role readable even when the editor contains very long captions.
    card.classList.add("nominee--compact");
    for (let lines = 4; lines >= 1; lines -= 1) {
      card.style.setProperty("--nominee-detail-lines", lines);
      if (fits()) return;
    }
    while (rows.length && !fits()) {
      rows.pop().hidden = true;
      more.hidden = false;
    }
    return;
  }
  let high = 1;
  for (let step = 0; step < 6; step += 1) {
    const density = (low + high) / 2;
    card.style.setProperty("--nominee-density", density);
    if (fits()) low = density;
    else high = density;
  }
  card.style.setProperty("--nominee-density", low);
}

function nominees() {
  let signature;
  let active;
  let leaving;
  let resizeFrame;

  function fit() {
    active?.querySelectorAll(".nominee").forEach(fitNominee);
  }

  addEventListener("resize", () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(fit);
  });

  function hideActive() {
    leaving?.remove();
    leaving = undefined;
    if (!active) return;
    const outgoing = active;
    active = undefined;
    if (motion.matches) {
      outgoing.remove();
      return;
    }

    outgoing.style.setProperty("--leaving-opacity", getComputedStyle(outgoing).opacity);
    outgoing.classList.add("nomination--leaving");
    outgoing.setAttribute("aria-hidden", "true");
    leaving = outgoing;
    setTimeout(() => {
      outgoing.remove();
      if (leaving === outgoing) leaving = undefined;
    }, 210);
  }

  return ({ nomination }) => {
    const next = JSON.stringify(nomination);
    if (next === signature) return;
    signature = next;
    hideActive();
    if (!nomination) return;

    active = fromTemplate("#nomination-template");
    active.querySelector(".nomination__title").textContent = nomination.category;
    const page = active.querySelector(".nomination__page");
    page.textContent = `${nomination.page} / ${nomination.pageCount}`;
    page.setAttribute("aria-label", `Страница ${nomination.page} из ${nomination.pageCount}`);
    page.hidden = nomination.pageCount <= 1;

    const count = nomination.nominees.length;
    const columns = count <= 3 ? count : Math.ceil(count / 2);
    const portraitColumns = Math.min(count, count <= 4 ? 2 : 3);
    const cards = active.querySelector(".nomination__cards");
    cards.style.setProperty("--landscape-columns", columns);
    cards.style.setProperty("--landscape-rows", Math.ceil(count / columns));
    cards.style.setProperty("--portrait-columns", portraitColumns);
    cards.style.setProperty("--portrait-rows", Math.ceil(count / portraitColumns));
    cards.toggleAttribute("data-sparse", count <= 3);
    cards.append(...nomination.nominees.map(renderNominee));
    stage.append(active);
    fit();
  };
}

function digits() {
  const balls = fromTemplate("#digits-template");
  const slots = [...balls.children];
  stage.append(balls);

  let round;
  let wanted = [];
  let count = 0;
  let pending = 0;

  function reset() {
    clearTimeout(pending);
    pending = 0;
    count = 0;
    for (const slot of slots) slot.replaceChildren();
    balls.hidden = true;
  }

  function revealNext() {
    if (pending || count >= wanted.length) return;

    const ball = document.createElement("div");
    ball.className = "ball";
    const number = document.createElement("span");
    number.className = "ball__number";
    number.textContent = wanted[count];
    ball.append(number);
    slots[count].append(ball);
    count += 1;
    balls.hidden = false;

    pending = setTimeout(() => {
      pending = 0;
      revealNext();
    }, motion.matches ? 210 : 550);
  }

  return state => {
    const next = state.digits.slice(0, slots.length);
    if (state.round !== round || wanted.slice(0, count).some((digit, index) => digit !== next[index])) {
      reset();
      round = state.round;
    }
    wanted = next;
    revealNext();
  };
}

function playCaptionDemo(update) {
  const phrases = [
    "ТЕСТ · Добрый вечер, коллеги! Сегодня вспоминаем самые яркие моменты года и знакомимся с героями нашего эфира.",
    "ТЕСТ · В студии ВИ.FM уже готовы истории команд, которые весь год помогали друг другу и радовали клиентов.",
    "ТЕСТ · Через несколько минут мы объявим имена номинантов. Спасибо всем, кто присоединился к новогоднему эфиру!",
  ].map(phrase => phrase.split(" "));
  let phraseIndex = 0;
  let wordCount = 0;
  const caption = { visible: true, text: "", partial: "", sequence: 0 };

  function advance() {
    const words = phrases[phraseIndex];
    wordCount = Math.min(wordCount + 4, words.length);
    if (wordCount < words.length) {
      caption.partial = words.slice(0, wordCount).join(" ");
    } else {
      caption.text = words.join(" ");
      caption.partial = "";
      caption.sequence += 1;
      phraseIndex = (phraseIndex + 1) % phrases.length;
      wordCount = 0;
    }
    update({ caption });
  }

  document.title = "ВИ.FM — Тест бегущей строки";
  advance();
  setInterval(advance, 700);
}

const views = { captions, nominees, digits };
const name = location.pathname.split("/").filter(Boolean).at(-1);
if (Object.hasOwn(views, name)) {
  const update = views[name]();
  const options = new URLSearchParams(location.search);
  if (name === "captions" && options.get("demo") === "1") {
    playCaptionDemo(update);
  } else if (options.get("preview") === "1") {
    addEventListener("message", event => {
      if (event.source === parent && event.origin === location.origin && event.data?.type === "vifm-preview") {
        update(event.data.state);
      }
    });
  } else {
    const events = new EventSource("/api/events");
    events.addEventListener("message", event => update(JSON.parse(event.data)));
  }
}
