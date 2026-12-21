const stage = document.querySelector("#stage");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const captionVariantNames = ["Появление", "Въезд", "Подсветка слова", "По фразам", "Смена вверх", "Две строки"];
const allCaptionVariants = captionVariantNames.length + 1;

function captionVariant(value) {
  return Number.isInteger(value) && value >= 1 && value <= captionVariantNames.length ? value : 2;
}

function fromTemplate(id) {
  return document.querySelector(id).content.firstElementChild.cloneNode(true);
}

function captions(container = stage, signal) {
  const panel = fromTemplate("#caption-template");
  const brand = panel.querySelector(".caption__brand");
  const line = panel.querySelector(".caption__line");
  const track = panel.querySelector(".caption__track");
  container.append(panel);

  if (!CSS.supports("max-width", "100cqw")) {
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width > 0) line.style.setProperty("--caption-line-width", `${contentRect.width}px`);
    });
    observer.observe(line);
    signal?.addEventListener("abort", () => observer.disconnect(), { once: true });
  }

  const words = [];
  let variant = 2;
  let confirmed = 0;
  let shown = 0;
  let lineStart = 0;
  let timer = 0;
  let shift;
  let pageShift;
  let leavingTrack;
  let upperTrack;
  let upperStart;
  let upperShift;
  let stream;
  let sequence;
  let lastText;
  let lastPartial;

  function reset() {
    clearTimeout(timer);
    timer = 0;
    stopShift();
    stopPageShift();
    sequence = lastText = lastPartial = undefined;
    confirmed = shown = lineStart = words.length = 0;
    clearUpperTrack();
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

  function stopPageShift() {
    pageShift?.cancel();
    upperShift?.cancel();
    pageShift = undefined;
    upperShift = undefined;
    leavingTrack?.remove();
    leavingTrack = undefined;
  }

  function clearUpperTrack() {
    upperTrack?.remove();
    upperTrack = upperStart = undefined;
    line.removeAttribute("data-two-lines");
  }

  function moveSecondLine(word, start, animate) {
    stopPageShift();
    const previous = upperTrack && animate && animationsEnabled() ? upperTrack.cloneNode(true) : null;
    if (!upperTrack) {
      upperTrack = document.createElement("p");
      upperTrack.className = "caption__track caption__track--upper";
      line.prepend(upperTrack);
      line.setAttribute("data-two-lines", "");
    }
    upperTrack.replaceChildren(...track.children);
    upperStart = lineStart;
    track.replaceChildren(word);
    lineStart = start;
    if (!previous) return;

    previous.setAttribute("aria-hidden", "true");
    line.prepend(previous);
    leavingTrack = previous;
    const options = { duration: 300, easing: "cubic-bezier(.27, .40, .23, 1)" };
    const rise = [{ transform: "translateY(100%)" }, { transform: "translateY(0)" }];
    previous.animate([{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(-100%)", opacity: 0 }], options);
    upperShift = upperTrack.animate(rise, options);
    const animation = track.animate(rise, options);
    pageShift = animation;
    animation.onfinish = () => {
      if (pageShift === animation) stopPageShift();
    };
  }

  function rebuildTwoLines() {
    lineStart = Math.min(shown, upperStart ?? lineStart);
    clearUpperTrack();
    track.replaceChildren();
    if (lineStart === shown && shown) restoreStaticLine();
    else {
      for (let index = lineStart; index < shown; index += 1) {
        const word = makeWord(words[index]);
        track.append(word);
        if (track.childElementCount > 1 && !lineFits()) {
          word.remove();
          moveSecondLine(word, index, false);
        }
      }
    }
    keepRecentWords();
  }

  function lineFits() {
    return track.getBoundingClientRect().width <= line.getBoundingClientRect().width + 1;
  }

  function fitStaticLine() {
    while (track.firstElementChild?.nextElementSibling && !lineFits()) {
      track.firstElementChild.remove();
      lineStart += 1;
    }
    keepRecentWords();
  }

  function restoreStaticLine() {
    while (lineStart > 0) {
      const word = makeWord(words[lineStart - 1]);
      track.prepend(word);
      if (!lineFits()) {
        word.remove();
        break;
      }
      lineStart -= 1;
    }
  }

  function replacePage(render) {
    stopPageShift();
    const previous = animationsEnabled() && track.firstElementChild ? track.cloneNode(true) : null;
    render();
    if (!previous) return;

    previous.setAttribute("aria-hidden", "true");
    line.prepend(previous);
    leavingTrack = previous;
    const vertical = variant === 5;
    const options = { duration: vertical ? 300 : 240, easing: "cubic-bezier(.27, .40, .23, 1)" };
    previous.animate(vertical ? [{ transform: "translateY(0)" }, { transform: "translateY(-100%)" }]
      : [{ opacity: 1 }, { opacity: 0 }], options);
    const animation = track.animate(vertical ? [{ transform: "translateY(100%)" }, { transform: "translateY(0)" }]
      : [{ opacity: 0 }, { opacity: 1 }], options);
    pageShift = animation;
    animation.onfinish = () => {
      if (pageShift === animation) stopPageShift();
    };
  }

  function keepRecentWords() {
    // Keep a short confirmed tail in case a provisional phrase retracts.
    const discard = Math.min(upperStart ?? lineStart, Math.max(confirmed - 96, 0));
    if (!discard) return;
    words.splice(0, discard);
    confirmed -= discard;
    shown -= discard;
    lineStart -= discard;
    if (upperStart !== undefined) upperStart -= discard;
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
    panel.hidden = false;
    if (variant !== 2) {
      if (variant === 3) settleWords();
      const node = makeWord(words[shown], variant === 1 || variant === 3);
      track.append(node);
      if (!lineFits()) {
        if (variant === 6 && track.childElementCount > 1) {
          node.remove();
          moveSecondLine(node, shown, true);
        } else if (variant === 5) {
          node.remove();
          replacePage(() => track.replaceChildren(node));
        } else {
          track.replaceChildren(node);
        }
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
    if (variant === 6) {
      stopPageShift();
      shown = length;
      rebuildTwoLines();
      return;
    }
    if (variant >= 3) {
      stopPageShift();
      const pageLost = length <= lineStart;
      shown = length;
      lineStart = Math.min(shown, lineStart);
      while (track.childElementCount > shown - lineStart) track.lastElementChild.remove();
      if (pageLost && shown) {
        restoreStaticLine();
      } else if (variant === 4 && !pageLost) {
        const end = nextPhraseEnd(lineStart);
        if (end > shown) revealPhrase(end, lineStart);
      }
      return;
    }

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

  function nextPhraseEnd(start = shown) {
    const confirmedEnd = start < confirmed ? confirmed : words.length;
    const limit = Math.min(start + 5, confirmedEnd);
    for (let end = start + 3; end <= limit; end += 1) {
      if (/[,.!?…:;]$/.test(words[end - 1])) return end;
    }
    return limit - start === 5 || (start < confirmed && limit === confirmed) ? limit : start;
  }

  function revealPhrase(end, start = shown) {
    panel.hidden = false;
    replacePage(() => {
      lineStart = start;
      track.replaceChildren(...words.slice(start, end).map(word => makeWord(word)));
      while (track.childElementCount > 1 && !lineFits()) {
        track.lastElementChild.remove();
        end -= 1;
      }
      shown = end;
    });
    keepRecentWords();
  }

  function scheduleReveal(delay) {
    timer = setTimeout(() => {
      timer = 0;
      revealPending();
    }, delay);
  }

  function revealPending() {
    if (timer || shown === words.length) return;
    if (variant === 4) {
      for (let end = nextPhraseEnd(); end > shown; end = nextPhraseEnd()) {
        revealPhrase(end);
        if (animationsEnabled()) {
          scheduleReveal(540);
          break;
        }
      }
      return;
    }
    if (!animationsEnabled()) {
      while (shown < words.length) revealWord();
      return;
    }

    revealWord();
    const pending = words.length - shown;
    if (pending) scheduleReveal(Math.max(35, 74 - pending * 2));
  }

  function fitVisibleLine() {
    if (panel.hidden) return;
    if (variant === 6) {
      rebuildTwoLines();
    } else if (variant >= 3) {
      fitStaticLine();
    } else {
      if (variant === 2) fillLeft();
      trimOffscreen();
    }
  }

  function update(state) {
    const { visible, text, partial } = state;
    const label = state.source === "test" ? "ТЕСТ" : "ВИ FM";
    if (brand.textContent !== label) brand.textContent = label;
    if (stream !== state.stream) {
      stream = state.stream;
      reset();
    }
    const nextVariant = captionVariant(state.variant);
    const changedVariant = variant !== nextVariant;
    if (changedVariant) {
      clearTimeout(timer);
      timer = 0;
      stopShift();
      stopPageShift();
      settleWords();
      if (variant === 6) clearUpperTrack();
      variant = nextVariant;
      panel.dataset.variant = variant;
      fitVisibleLine();
    }
    if (!visible || (!text && !partial)) {
      reset();
      return;
    }
    if (state.sequence < sequence || (state.sequence === sequence && text !== lastText)) {
      reset();
    }
    if (state.sequence === sequence && partial === lastPartial) {
      if (changedVariant) revealPending();
      return;
    }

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
    panel.hidden = words.length === 0 || (variant === 4 && shown === 0);
    revealPending();
  }

  function settleAnimation() {
    clearTimeout(timer);
    timer = 0;
    stopShift();
    stopPageShift();
    settleWords();
    if (variant >= 3) fitVisibleLine();
    else if (!panel.hidden) trimOffscreen();
    revealPending();
  }
  motion.addEventListener("change", settleAnimation, { signal });
  document.addEventListener("visibilitychange", settleAnimation, { signal });
  addEventListener("resize", () => {
    if (panel.hidden) return;
    stopShift();
    stopPageShift();
    fitVisibleLine();
  }, { signal });
  signal?.addEventListener("abort", reset, { once: true });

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

  return card;
}

function nominees(preview, reducedMotion) {
  const motionMode = reducedMotion ? "reduced" : preview ? "system" : "full";
  document.documentElement.dataset.nominationMotion = motionMode;
  let signature;
  let active;
  let leaving;
  let leavingTimer;
  let copyObserver;

  function removeLeaving() {
    clearTimeout(leavingTimer);
    leaving?.remove();
    leaving = undefined;
  }

  function hideActive() {
    removeLeaving();
    if (!active) return;
    copyObserver?.disconnect();
    copyObserver = undefined;
    const outgoing = active;
    active = undefined;
    if (reducedMotion || (preview && motion.matches)) {
      outgoing.remove();
      return;
    }

    outgoing.style.setProperty("--leaving-opacity", getComputedStyle(outgoing).opacity);
    outgoing.classList.add("nomination--leaving");
    outgoing.setAttribute("aria-hidden", "true");
    leaving = outgoing;
    outgoing.addEventListener("animationend", event => {
      if (event.target === outgoing && event.animationName === "nomination-out" && leaving === outgoing) {
        removeLeaving();
      }
    });
    // Keep the slide until the rendered transition ends, with a fallback if CSS is unavailable.
    leavingTimer = setTimeout(removeLeaving, 1000);
  }

  return ({ nomination }) => {
    const next = JSON.stringify(nomination);
    if (next === signature) return;
    signature = next;
    hideActive();
    if (!nomination) return;

    active = fromTemplate("#nomination-template");
    active.querySelector(".nomination__title").textContent = nomination.category;

    const count = nomination.nominees.length;
    const columns = count <= 5 ? count : Math.ceil(count / 2);
    const portraitColumns = Math.min(count, count <= 4 ? 2 : 3);
    const cards = active.querySelector(".nomination__cards");
    cards.style.setProperty("--landscape-columns", columns);
    cards.style.setProperty("--landscape-rows", Math.ceil(count / columns));
    cards.style.setProperty("--portrait-columns", portraitColumns);
    cards.style.setProperty("--portrait-rows", Math.ceil(count / portraitColumns));
    cards.toggleAttribute("data-sparse", count <= 3);
    cards.toggleAttribute("data-single-row", columns === count);
    cards.append(...nomination.nominees.map(renderNominee));
    stage.append(active);

    const copies = [...cards.querySelectorAll(".nominee__copy")];
    function fitCopyHeight() {
      const height = Math.max(0, ...copies.map(copy => copy.getBoundingClientRect().height));
      cards.style.setProperty("--nominee-copy-height", `${Math.ceil(height)}px`);
    }
    fitCopyHeight();
    copyObserver = new ResizeObserver(fitCopyHeight);
    for (const copy of copies) copyObserver.observe(copy);
  };
}

function digitSounds() {
  if (!window.AudioContext) return;
  const context = new AudioContext();
  const files = { reveal: "/digit-reveal.wav", clear: "/digit-clear.wav" };
  const sounds = {};
  const playing = {};
  let backgroundBuffer;
  let backgroundSource;
  let backgroundGain;
  let backgroundLevel = null;

  for (const [cue, url] of Object.entries(files)) {
    fetch(url).then(response => response.arrayBuffer())
      .then(data => context.decodeAudioData(data))
      .then(buffer => { sounds[cue] = buffer; })
      .catch(() => { /* The display also works with sound unavailable. */ });
  }
  addEventListener("click", () => {
    if (context.state === "suspended") context.resume().catch(() => {});
  });

  function setBackground(settings) {
    const level = settings?.enabled && Number.isFinite(settings.levelDb) ? settings.levelDb : null;
    if (level === backgroundLevel) return;
    backgroundLevel = level;
    if (level === null) {
      if (backgroundSource) {
        backgroundSource.stop();
        backgroundSource.disconnect();
        backgroundGain.disconnect();
        backgroundSource = undefined;
      }
      return;
    }

    const gain = Math.pow(10, level / 20);
    if (backgroundSource) {
      backgroundGain.gain.value = gain;
      return;
    }
    if (!backgroundBuffer) {
      // Triangular noise at approximately −52 dBFS RMS with the slider at 0 dB.
      backgroundBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const samples = backgroundBuffer.getChannelData(0);
      for (let index = 0; index < samples.length; index += 1) {
        samples[index] = (Math.random() - Math.random()) * (100 / 16384);
      }
    }
    backgroundGain = context.createGain();
    backgroundGain.gain.value = gain;
    backgroundGain.connect(context.destination);
    backgroundSource = context.createBufferSource();
    backgroundSource.buffer = backgroundBuffer;
    backgroundSource.loop = true;
    backgroundSource.connect(backgroundGain);
    backgroundSource.start();
  }

  function playCue(cue) {
    if (context.state !== "running" || !sounds[cue]) return;
    playing[cue]?.stop();
    const source = context.createBufferSource();
    source.buffer = sounds[cue];
    source.connect(context.destination);
    source.onended = () => {
      if (playing[cue] === source) delete playing[cue];
    };
    playing[cue] = source;
    source.start();
  }
  return { playCue, setBackground };
}

function digits(sounds) {
  const balls = fromTemplate("#digits-template");
  const slots = [...balls.children];
  stage.append(balls);

  let round;
  let wanted = [];
  let count = 0;
  let pending = 0;
  let silentUntil = 0;

  function reset() {
    clearTimeout(pending);
    pending = 0;
    count = 0;
    for (const slot of slots) slot.replaceChildren();
    balls.hidden = true;
    silentUntil = 0;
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
    if (count > silentUntil) sounds?.playCue("reveal");

    pending = setTimeout(() => {
      pending = 0;
      revealNext();
    }, motion.matches ? 210 : 550);
  }

  return (state, baseline = false) => {
    sounds?.setBackground(state.digitBackground);
    const next = state.digits.slice(0, slots.length);
    const roundChanged = state.round !== round;
    const replaced = wanted.slice(0, count).some((digit, index) => digit !== next[index]);
    const syncing = baseline || round === undefined || state.round < round || (!roundChanged && replaced);
    if (roundChanged || replaced) {
      if (!syncing && roundChanged && wanted.length) sounds?.playCue("clear");
      reset();
    }
    if (syncing) silentUntil = next.length;
    round = state.round;
    wanted = next;
    revealNext();
  };
}

function playCaptionDemo(update, controls) {
  const phrases = [
    "Добрый вечер, коллеги! Сегодня вспоминаем самые яркие моменты года и знакомимся с героями нашего эфира.",
    "В студии ВИ FM уже готовы истории команд, которые весь год помогали друг другу и радовали клиентов.",
    "Через несколько минут мы объявим имена номинантов. Спасибо всем, кто присоединился к новогоднему эфиру!",
  ].map(phrase => phrase.split(" "));
  const wordIntervals = [235, 190, 280, 220, 310];
  let phraseIndex = 0;
  let wordCount = 0;
  let timer;
  let delay;
  let playing = true;
  const caption = { visible: true, text: "", partial: "", sequence: 0, source: "test" };

  function advance() {
    const words = phrases[phraseIndex];
    wordCount += 1;
    const pause = wordCount === words.length;
    delay = pause ? 1850 : wordIntervals[wordCount % wordIntervals.length];
    if (!pause) {
      caption.partial = words.slice(0, wordCount).join(" ");
    } else {
      caption.text = words.join(" ");
      caption.partial = "";
      caption.sequence += 1;
      phraseIndex = (phraseIndex + 1) % phrases.length;
      wordCount = 0;
    }
    update(caption);
    timer = setTimeout(advance, delay);
  }

  if (controls) {
    const { toggle, restart } = controls;
    toggle.addEventListener("click", () => {
      playing = !playing;
      toggle.textContent = playing ? "Пауза" : "Продолжить";
      if (playing) timer = setTimeout(advance, delay);
      else clearTimeout(timer);
    });
    restart.addEventListener("click", () => {
      clearTimeout(timer);
      update({ ...caption, visible: false });
      Object.assign(caption, { text: "", partial: "", sequence: 0 });
      phraseIndex = wordCount = 0;
      playing = true;
      toggle.textContent = "Пауза";
      advance();
    });
  }
  advance();
}

function captionComparison(list, signal) {
  const renderers = captionVariantNames.map((name, index) => {
    const variant = index + 1;
    const row = fromTemplate("#caption-demo-row-template");
    row.querySelector("h2").textContent = `${variant} · ${name}`;
    list.append(row);
    const update = captions(row.querySelector(".caption-demo__slot"), signal);
    row.querySelector(".caption").dataset.variant = variant;
    return caption => update({ caption: { ...caption, variant } });
  });
  return caption => {
    for (const render of renderers) render(caption);
  };
}

function compareCaptions() {
  document.title = "ВИ FM — Все варианты бегущей строки";
  document.body.classList.add("caption-demo-page");
  stage.classList.add("stage--caption-demo");
  const panel = fromTemplate("#caption-demo-template");
  stage.append(panel);
  const update = captionComparison(panel.querySelector(".caption-demo__list"));
  playCaptionDemo(update, { toggle: panel.querySelector("#caption-demo-pause"), restart: panel.querySelector("#caption-demo-restart") });
}

function captionDisplay() {
  let comparing;
  let controller;
  let update;
  let fade;
  return state => {
    const { caption } = state;
    const next = caption.variant === allCaptionVariants;
    if (next !== comparing) {
      fade?.cancel();
      fade = undefined;
      controller?.abort();
      controller = new AbortController();
      stage.replaceChildren();
      comparing = next;
      if (comparing) {
        const list = document.createElement("section");
        list.className = "caption-live-all";
        list.setAttribute("aria-label", "Все варианты бегущей строки");
        stage.append(list);
        const render = captionComparison(list, controller.signal);
        update = ({ caption }) => {
          list.hidden = !caption.visible || (!caption.text && !caption.partial);
          render(caption);
        };
      } else {
        update = captions(stage, controller.signal);
      }
    }
    if (caption.visible && !caption.text && !caption.partial && !motion.matches && !document.hidden
        && stage.querySelector(".caption:not([hidden])")) {
      if (!fade) {
        const animation = stage.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: "forwards" });
        fade = animation;
        animation.onfinish = () => {
          if (fade !== animation) return;
          fade = undefined;
          update(state);
          animation.cancel();
        };
      }
      return;
    }
    fade?.cancel();
    fade = undefined;
    update(state);
  };
}

const name = location.pathname.split("/").filter(Boolean).at(-1);
const options = new URLSearchParams(location.search);
const demo = name === "captions" ? options.get("demo") : null;
const preview = options.get("preview") === "1";
const views = {
  captions: captionDisplay,
  nominees: () => nominees(preview, options.get("motion") === "reduce"),
  digits: () => digits(preview ? undefined : digitSounds()),
};
if (demo === "all") {
  compareCaptions();
} else if (Object.hasOwn(views, name)) {
  const update = demo === "1" ? captions() : views[name]();
  if (demo === "1") {
    const variant = captionVariant(Number(options.get("variant")));
    document.title = `ВИ FM — Тест бегущей строки · Вариант ${variant}`;
    playCaptionDemo(caption => update({ caption: { ...caption, variant } }));
  } else if (preview) {
    addEventListener("message", event => {
      if (event.source === parent && event.origin === location.origin && event.data?.type === "vifm-preview") {
        update(event.data.state);
      }
    });
  } else {
    const events = new EventSource("/api/events");
    let baseline = true;
    events.addEventListener("open", () => { baseline = true; });
    events.addEventListener("message", event => {
      update(JSON.parse(event.data), baseline);
      baseline = false;
    });
  }
}
