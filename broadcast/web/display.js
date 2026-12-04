const stage = document.querySelector("#stage");
const motion = matchMedia("(prefers-reduced-motion: reduce)");

function fromTemplate(id) {
  return document.querySelector(id).content.firstElementChild.cloneNode(true);
}

function captions() {
  const panel = fromTemplate("#caption-template");
  const line = panel.querySelector(".caption__line");
  const track = panel.querySelector(".caption__track");
  stage.append(panel);

  const words = [];
  let variant = 2;
  let confirmed = 0;
  let shown = 0;
  let lineStart = 0;
  let timer = 0;
  let shift;
  let sequence;
  let lastText;
  let lastPartial;

  function reset() {
    clearTimeout(timer);
    timer = 0;
    stopShift();
    sequence = lastText = lastPartial = undefined;
    confirmed = shown = lineStart = words.length = 0;
    track.replaceChildren();
    panel.hidden = true;
  }

  function animationsEnabled() {
    return !motion.matches && !document.hidden;
  }

  function makeWord(word, enter = false) {
    const node = document.createElement("span");
    node.className = "caption__word";
    if (enter && animationsEnabled()) node.classList.add("caption__word--enter");
    node.textContent = word;
    return node;
  }

  function settleWords() {
    for (const word of track.children) word.classList.remove("caption__word--enter");
  }

  track.addEventListener("animationend", ({ target }) => {
    target.classList.remove("caption__word--enter");
  });

  function stopShift() {
    shift?.cancel();
    shift = undefined;
  }

  function keepRecentWords() {
    // Keep a short confirmed tail in case a provisional phrase retracts.
    const discard = Math.min(lineStart, Math.max(confirmed - 96, 0));
    if (!discard) return;
    words.splice(0, discard);
    confirmed -= discard;
    shown -= discard;
    lineStart -= discard;
  }

  function trimOffscreen() {
    const edge = line.getBoundingClientRect().left;
    while (track.firstElementChild?.nextElementSibling) {
      const { left, right } = track.firstElementChild.getBoundingClientRect();
      if (variant === 1 ? left >= edge - 1 : right > edge) break;
      track.firstElementChild.remove();
      lineStart += 1;
    }
    keepRecentWords();
  }

  function fillLeft() {
    const edge = line.getBoundingClientRect().left;
    while (lineStart > 0 && track.getBoundingClientRect().left > edge) {
      lineStart -= 1;
      track.prepend(makeWord(words[lineStart]));
    }
  }

  function slideFrom(offset) {
    if (!animationsEnabled() || Math.abs(offset) < .5) {
      trimOffscreen();
      return;
    }

    const animation = track.animate(
      [{ transform: `translateX(${offset}px)` }, { transform: "translateX(0)" }],
      { duration: 320, easing: "cubic-bezier(.27, .40, .23, 1)" },
    );
    shift = animation;
    animation.onfinish = () => {
      if (shift !== animation) return;
      shift = undefined;
      trimOffscreen();
    };
  }

  function revealWord() {
    if (variant === 1) {
      const node = makeWord(words[shown], true);
      track.append(node);
      if (track.getBoundingClientRect().left < line.getBoundingClientRect().left - 1) {
        track.replaceChildren(node);
        lineStart = shown;
      }
      shown += 1;
      keepRecentWords();
      return;
    }

    trimOffscreen();
    // Start from the current visual position even if another word is still sliding.
    const left = track.getBoundingClientRect().left;
    stopShift();
    track.append(makeWord(words[shown], true));
    shown += 1;
    slideFrom(left - track.getBoundingClientRect().left);
  }

  function retractWords(length) {
    const anchor = track.children[length - lineStart - 1];
    const left = anchor?.getBoundingClientRect().left;
    const pageLost = length <= lineStart;
    stopShift();
    shown = length;
    lineStart = Math.min(shown, lineStart);
    while (track.childElementCount > shown - lineStart) track.lastElementChild.remove();
    if (variant === 2 || pageLost) fillLeft();
    slideFrom(variant === 2 && anchor ? left - anchor.getBoundingClientRect().left : 0);
  }

  function revealPending() {
    if (timer || shown === words.length) return;
    if (!animationsEnabled()) {
      while (shown < words.length) revealWord();
      return;
    }

    revealWord();
    const pending = words.length - shown;
    if (pending) {
      timer = setTimeout(() => {
        timer = 0;
        revealPending();
      }, Math.max(35, 74 - pending * 2));
    }
  }

  function update(state) {
    const { visible, text, partial } = state;
    const nextVariant = state.variant === 1 ? 1 : 2;
    if (variant !== nextVariant) {
      stopShift();
      settleWords();
      variant = nextVariant;
      panel.dataset.variant = variant;
      if (!panel.hidden) {
        if (variant === 2) fillLeft();
        trimOffscreen();
      }
    }
    if (!visible || (!text && !partial)) {
      reset();
      return;
    }
    if (state.sequence < sequence || (state.sequence === sequence && text !== lastText)) {
      reset();
    }
    if (state.sequence === sequence && partial === lastPartial) return;

    const final = state.sequence === sequence ? [] : (text.match(/\S+/g) ?? []);
    const next = final.concat(partial.match(/\S+/g) ?? []);
    // Vosk can revise the end of a draft. Keep every word in the unchanged prefix.
    let unchanged = confirmed;
    while (unchanged < shown && words[unchanged] === next[unchanged - confirmed]) {
      unchanged += 1;
    }
    words.splice(confirmed, words.length - confirmed, ...next);
    confirmed += final.length;
    if (unchanged < shown) retractWords(unchanged);
    sequence = state.sequence;
    lastText = text;
    lastPartial = partial;
    panel.hidden = words.length === 0;
    revealPending();
  }

  function settleAnimation() {
    clearTimeout(timer);
    timer = 0;
    stopShift();
    settleWords();
    if (!panel.hidden) trimOffscreen();
    revealPending();
  }
  motion.addEventListener("change", settleAnimation);
  document.addEventListener("visibilitychange", settleAnimation);
  addEventListener("resize", () => {
    if (panel.hidden) return;
    stopShift();
    if (variant === 2) fillLeft();
    trimOffscreen();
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
  const firstDetail = nominee.details?.find(({ label, text }) => label || text);
  if (firstDetail) {
    const { label, text } = firstDetail;
    const title = details.querySelector("dt");
    const value = details.querySelector("dd");
    title.textContent = label;
    title.hidden = !label;
    value.textContent = text;
    value.hidden = !text;
    details.hidden = false;
  }
  return card;
}

function nominees() {
  let signature;
  let active;
  let leaving;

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

function playCaptionDemo(update, variant) {
  const phrases = [
    "Добрый вечер, коллеги! Сегодня вспоминаем самые яркие моменты года и знакомимся с героями нашего эфира.",
    "В студии ВИ.FM уже готовы истории команд, которые весь год помогали друг другу и радовали клиентов.",
    "Через несколько минут мы объявим имена номинантов. Спасибо всем, кто присоединился к новогоднему эфиру!",
  ].map(phrase => phrase.split(" "));
  const wordIntervals = [235, 190, 280, 220, 310];
  let phraseIndex = 0;
  let wordCount = 0;
  const caption = { visible: true, text: "", partial: "", sequence: 0, variant };

  function advance() {
    const words = phrases[phraseIndex];
    wordCount += 1;
    const pause = wordCount === words.length;
    const delay = pause ? 1850 : wordIntervals[wordCount % wordIntervals.length];
    if (!pause) {
      caption.partial = words.slice(0, wordCount).join(" ");
    } else {
      caption.text = words.join(" ");
      caption.partial = "";
      caption.sequence += 1;
      phraseIndex = (phraseIndex + 1) % phrases.length;
      wordCount = 0;
    }
    update({ caption });
    setTimeout(advance, delay);
  }

  document.title = `ВИ.FM — Тест бегущей строки · Вариант ${variant}`;
  stage.querySelector(".caption__brand").textContent = "ТЕСТ";
  advance();
}

const views = { captions, nominees, digits };
const name = location.pathname.split("/").filter(Boolean).at(-1);
if (Object.hasOwn(views, name)) {
  const update = views[name]();
  const options = new URLSearchParams(location.search);
  if (name === "captions" && options.get("demo") === "1") {
    playCaptionDemo(update, options.get("variant") === "1" ? 1 : 2);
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
