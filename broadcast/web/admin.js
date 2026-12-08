"use strict";

const byId = (id) => document.getElementById(id);
const audioInput = byId("audio-input");
const refreshDevices = byId("refresh-devices");
const capture = byId("capture");
const captionVariants = [...byId("caption-variants").querySelectorAll("[data-caption-variant]")];
const captionDemo = byId("caption-demo");
const nominationSelect = byId("nomination-select");
const nomineeSelect = byId("nominee-select");
const dialog = byId("nominee-dialog");
const form = byId("nominee-form");
const fileInput = byId("nominee-photo");
const fields = byId("field-list");
const digitButtons = [...document.querySelectorAll("[data-digit]")];
const slots = [...byId("digit-slots").children];
const previews = [...document.querySelectorAll(".monitor iframe")];

const captureLabels = {
  idle: "Захват остановлен",
  starting: "Подключаем аудиовход…",
  listening: "Идёт распознавание",
  stopping: "Останавливаем захват…",
  error: "Ошибка аудиовхода",
};

let state;
let connected = false;
let pending = false;
let deviceBusy = false;
let deviceError = "";
let editorBusy = false;
let editingId = null;
let savedPhoto = "";
let draftPhoto = "";
let removePhoto = false;
let catalogSignature = "";
let nomineeOptionsSignature = "";
let nominations = new Map();
let plannedPage = 1;
let previewSignature = "";
let audioSignature = "";
let digitsSignature = "";
let lastDeviceChoice = "";

function setText(node, text) {
  const value = String(text);
  if (node.textContent !== value) node.textContent = value;
}

function message(node, text = "") {
  setText(node, text);
  node.hidden = !text;
}

function publishPreview(frame) {
  if (state) {
    frame.contentWindow?.postMessage({ type: "vifm-preview", state }, location.origin);
  }
}

function updatePreview() {
  if (!state) return;
  const { visible, status, sequence, text, partial, variant } = state.caption;
  const key = JSON.stringify([visible, status, sequence, text, partial, variant, state.nomination, state.digits, state.round]);
  if (key !== previewSignature) {
    previewSignature = key;
    for (const frame of previews) publishPreview(frame);
  }
}

function selectedNominee() {
  return state?.nominees.find((nominee) => nominee.id === nomineeSelect.value);
}

function updateNominations() {
  const nominees = state?.nominees ?? [];
  const signature = JSON.stringify(nominees.map(({ id, name, category }) => [id, name, category]));
  if (catalogSignature === signature) return;
  catalogSignature = signature;
  const category = nominationSelect.value;
  nominations = new Map();
  for (const nominee of nominees) {
    if (!nominations.has(nominee.category)) nominations.set(nominee.category, []);
    nominations.get(nominee.category).push(nominee);
  }
  const categories = [...nominations.keys()];
  nominationSelect.replaceChildren(...(categories.length
    ? categories.map(name => new Option(name, name))
    : [new Option("Блоков пока нет", "")]));
  byId("nomination-categories").replaceChildren(...categories.map(name => new Option(name, name)));
  if (nominations.has(category)) {
    nominationSelect.value = category;
  } else {
    const active = state?.nomination?.category;
    if (nominations.has(active)) nominationSelect.value = active;
    plannedPage = 1;
  }
}

function nominationControls() {
  const category = nominationSelect.value;
  const nominees = nominations.get(category) ?? [];
  const live = state?.nomination;
  const onAir = live?.category === category;
  const pageCount = Math.ceil(nominees.length / (state?.nomineesPerPage ?? 1));
  const page = Math.min(onAir ? live.page : plannedPage, pageCount || 1);
  return { category, nominees, live, onAir, pageCount, page };
}

function drawNominees() {
  updateNominations();
  const { nominees, live, onAir, pageCount, page } = nominationControls();
  plannedPage = page;
  const signature = JSON.stringify(nominees.map(({ id, name }) => [id, name]));
  if (nomineeOptionsSignature !== signature) {
    const previous = nomineeSelect.value;
    const options = nominees.map(({ id, name }) => new Option(name, id));
    nomineeSelect.replaceChildren(...(options.length ? options : [new Option("Карточек пока нет", "")]));
    if (nominees.some(({ id }) => id === previous)) nomineeSelect.value = previous;
    nomineeOptionsSignature = signature;
  }
  const locked = !connected || pending;
  const marker = live?.pageCount > 1 ? ` · ${live.page} из ${live.pageCount}` : "";
  const status = byId("nominee-status");
  setText(status, live ? `В эфире · ${live.category}${marker}` : "В эфире · пусто");
  status.dataset.live = Boolean(live);
  byId("nomination-navigation").hidden = Math.max(pageCount, onAir ? live.pageCount : 0) <= 1;
  setText(byId("nomination-page"), `Страница ${page} из ${pageCount || 1}`);
  byId("nomination-previous").disabled = locked || page <= 1;
  byId("nomination-next").disabled = locked || page >= pageCount;
  byId("edit-nominee").hidden = !nominees.length;
  byId("edit-nominee").disabled = locked || !nominees.length;
  byId("show-nominee").disabled = locked || !nominees.length;
  byId("hide-nominee").disabled = locked || !live;
  byId("add-nominee").disabled = locked;
  nominationSelect.disabled = locked || !nominations.size;
  nomineeSelect.disabled = locked || !nominees.length;
}

function turnNominationPage(offset) {
  const { category, page, pageCount, onAir } = nominationControls();
  const next = page + offset;
  if (next < 1 || next > pageCount) return;
  if (onAir) {
    action("nominee.show", { category, page: next });
  } else {
    plannedPage = next;
    drawNominees();
  }
}

function drawAudio() {
  const caption = state?.caption;
  const status = caption?.status ?? "idle";
  const active = status === "listening" || status === "starting";
  const locked = active || status === "stopping";
  if (locked && [...audioInput.options].some(({ value }) => value === caption.device)) {
    audioInput.value = caption.device;
  }
  capture.disabled = !connected || pending || status === "stopping" || (!active && (!audioInput.value || deviceBusy));
  setText(capture, active || status === "stopping" ? "Остановить" : "Запустить");
  capture.classList.toggle("primary", !active && status !== "stopping");
  capture.classList.toggle("secondary", active || status === "stopping");
  audioInput.disabled = !connected || deviceBusy || locked || !audioInput.value;
  refreshDevices.disabled = !connected || deviceBusy || locked;
  const toggle = byId("toggle-caption");
  toggle.disabled = !connected || pending;
  setText(toggle, caption?.visible === false ? "Показать строку" : "Скрыть строку");
  const variant = String(caption?.variant ?? 2);
  for (const button of captionVariants) {
    button.disabled = !connected;
    button.setAttribute("aria-disabled", String(!connected || pending));
    button.setAttribute("aria-pressed", String(button.dataset.captionVariant === variant));
  }
  const demo = `/display/captions?demo=1&variant=${variant}`;
  if (captionDemo.getAttribute("href") !== demo) captionDemo.href = demo;
  const key = JSON.stringify([status, caption?.partial, caption?.text, caption?.error, deviceError]);
  if (audioSignature !== key) {
    audioSignature = key;
    const label = byId("capture-status");
    setText(label, captureLabels[status] ?? captureLabels.idle);
    label.dataset.live = status === "listening";
    label.dataset.error = status === "error";
    setText(byId("caption-sample"), caption?.partial || caption?.text || "Распознанная речь появится здесь.");
    message(byId("audio-error"), deviceError || caption?.error);
  }
  byId("audio-level").value = caption?.level ?? 0;
}

function drawDigits() {
  const digits = state?.digits ?? [];
  const key = JSON.stringify(digits);
  if (key !== digitsSignature) {
    digitsSignature = key;
    setText(byId("digit-status"), `В эфире · ${digits.length} из 3`);
    byId("digit-status").dataset.live = Boolean(digits.length);
    slots.forEach((slot, index) => {
      setText(slot, digits[index] ?? "–");
      slot.toggleAttribute("data-filled", index < digits.length);
    });
  }
  digitButtons.forEach((button) => { button.disabled = !connected || pending || digits.length >= 3; });
  byId("clear-digits").disabled = !connected || pending || !digits.length;
}

function render() {
  drawAudio();
  drawNominees();
  drawDigits();
}

function receive(next, newConnection = false) {
  if (!newConnection && state && next.version < state.version) return;
  state = next;
  render();
  updatePreview();
}

async function request(url, body) {
  const options = body ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  } : undefined;
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Действие не выполнено.");
  return result;
}

async function action(command, body = {}, errorNode = byId("action-error")) {
  if (pending) return undefined;
  pending = true;
  message(errorNode);
  render();
  try {
    const result = await request("/api/action", { ...body, action: command });
    receive(result.state);
    return result;
  } catch (error) {
    message(errorNode, error instanceof TypeError ? "Сервер не ответил. Проверьте подключение." : error.message);
    return undefined;
  } finally {
    pending = false;
    render();
  }
}

async function discoverDevices() {
  if (deviceBusy) return;
  deviceBusy = true;
  deviceError = "";
  if (!audioInput.value) setText(audioInput.options[0], "Поиск устройств…");
  render();
  try {
    const { devices } = await request("/api/devices");
    const options = devices.map(({ id, name }) => new Option(name, id));
    audioInput.replaceChildren(...(options.length ? options : [new Option("Аудиовходы не найдены", "")]));
    const preferred = state?.caption.device || lastDeviceChoice || state?.preferredDevice;
    if (devices.some(({ id }) => id === preferred)) audioInput.value = preferred;
  } catch (error) {
    deviceError = error instanceof TypeError ? "Не удалось получить аудиовходы. Обновите список." : error.message;
    if (!audioInput.value) audioInput.replaceChildren(new Option("Аудиовходы недоступны", ""));
  } finally {
    deviceBusy = false;
    render();
  }
}

function setConnection(next) {
  const previous = connected;
  connected = next;
  byId("connection").dataset.state = next ? "ready" : "lost";
  setText(byId("connection-text"), next ? "Сервер подключён" : "Связь потеряна");
  render();
  if (next && !previous) discoverDevices();
}

function displayPhoto() {
  const source = draftPhoto || (removePhoto ? "" : savedPhoto);
  const image = byId("photo-preview");
  if (source) image.src = source;
  else image.removeAttribute("src");
  image.hidden = !source;
  byId("photo-empty").hidden = Boolean(source);
  byId("remove-photo").hidden = !source;
}

function releasePhoto() {
  if (draftPhoto) URL.revokeObjectURL(draftPhoto);
  draftPhoto = "";
}

function createField({ label = "", text = "" } = {}, focus = false) {
  if (fields.children.length >= 8) return;
  const row = document.createElement("div");
  row.className = "extra-field";
  for (const [title, value, limit] of [["Название", label, 60], ["Подпись", text, 180]]) {
    const wrapper = document.createElement("label");
    wrapper.textContent = title;
    const input = document.createElement("input");
    input.value = value;
    input.maxLength = limit;
    wrapper.append(input);
    row.append(wrapper);
  }
  const button = byId("close-dialog").cloneNode(true);
  button.removeAttribute("id");
  button.setAttribute("aria-label", "Убрать строку");
  button.title = "Убрать строку";
  button.addEventListener("click", () => {
    row.remove();
    byId("add-field").disabled = false;
    byId("add-field").focus();
  });
  row.append(button);
  fields.append(row);
  byId("add-field").disabled = fields.children.length >= 8;
  if (focus) row.querySelector("input").focus();
}

function openEditor(nominee) {
  editingId = nominee?.id ?? null;
  savedPhoto = nominee?.photo ?? "";
  releasePhoto();
  removePhoto = false;
  form.reset();
  for (const field of ["name", "category", "role"]) {
    form.elements.namedItem(field).value = nominee?.[field] ?? "";
  }
  if (!nominee) form.elements.namedItem("category").value = nominationSelect.value;
  fields.replaceChildren();
  for (const detail of nominee?.details ?? []) createField(detail);
  byId("add-field").disabled = fields.children.length >= 8;
  byId("dialog-title").textContent = nominee ? "Редактировать карточку" : "Новая карточка";
  byId("delete-nominee").hidden = !nominee;
  message(byId("form-error"));
  displayPhoto();
  dialog.showModal();
  form.elements.namedItem("name").focus();
}

function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",", 2)[1]);
    reader.onerror = () => reject(new Error("Не удалось прочитать фото."));
    reader.readAsDataURL(file);
  });
}

function setEditorBusy(busy) {
  editorBusy = busy;
  for (const id of ["save-nominee", "delete-nominee", "close-dialog", "cancel-dialog"]) byId(id).disabled = busy;
}

const events = new EventSource("/api/events");
events.onmessage = ({ data }) => {
  const next = JSON.parse(data);
  const reconnect = !connected;
  receive(next, reconnect);
  if (reconnect) setConnection(true);
};
events.onerror = () => setConnection(false);

for (const frame of previews) frame.addEventListener("load", () => publishPreview(frame));
for (const link of document.querySelectorAll('a[href^="/display/"]')) {
  link.addEventListener("click", (event) => {
    if (window.chrome?.webview || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const display = window.open(link.href, `vifm-${link.pathname.split("/").at(-1)}${link.search ? "-demo" : ""}`,
      "popup,width=1280,height=720");
    if (display) {
      display.focus();
      event.preventDefault();
    }
  });
}
audioInput.addEventListener("change", () => { lastDeviceChoice = audioInput.value; });
refreshDevices.addEventListener("click", discoverDevices);
capture.addEventListener("click", () => {
  if (["starting", "listening"].includes(state.caption.status)) action("caption.stop");
  else action("caption.start", { device: audioInput.value });
});
byId("toggle-caption").addEventListener("click", () => action("caption.toggle"));
for (const button of captionVariants) {
  const variant = Number(button.dataset.captionVariant);
  button.addEventListener("click", () => {
    if (connected && state.caption.variant !== variant) action("caption.variant", { variant });
  });
}
nominationSelect.addEventListener("change", () => {
  plannedPage = 1;
  drawNominees();
});
byId("add-nominee").addEventListener("click", () => openEditor());
byId("edit-nominee").addEventListener("click", () => openEditor(selectedNominee()));
byId("nomination-previous").addEventListener("click", () => turnNominationPage(-1));
byId("nomination-next").addEventListener("click", () => turnNominationPage(1));
byId("show-nominee").addEventListener("click", () => {
  const { category, page } = nominationControls();
  action("nominee.show", { category, page });
});
byId("hide-nominee").addEventListener("click", () => action("nominee.hide"));
for (const button of digitButtons) {
  button.addEventListener("click", () => action("digit.add", { digit: Number(button.dataset.digit) }));
}
byId("clear-digits").addEventListener("click", () => action("digit.clear"));
byId("close-dialog").addEventListener("click", () => dialog.close());
byId("cancel-dialog").addEventListener("click", () => dialog.close());
dialog.addEventListener("cancel", (event) => {
  if (editorBusy) event.preventDefault();
});
dialog.addEventListener("close", releasePhoto);
byId("add-field").addEventListener("click", () => createField(undefined, true));

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  if (file && (file.size > 8 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type))) {
    fileInput.value = "";
    releasePhoto();
    displayPhoto();
    message(byId("form-error"), "Выберите фото JPG, PNG или WebP размером до 8 МБ.");
    return;
  }
  releasePhoto();
  if (file) {
    draftPhoto = URL.createObjectURL(file);
    removePhoto = false;
  }
  displayPhoto();
  message(byId("form-error"));
});

byId("remove-photo").addEventListener("click", () => {
  releasePhoto();
  fileInput.value = "";
  removePhoto = true;
  displayPhoto();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (editorBusy) return;
  setEditorBusy(true);
  try {
    const payload = Object.fromEntries(new FormData(form));
    delete payload.photo;
    payload.id = editingId;
    payload.removePhoto = removePhoto;
    payload.details = Array.from(fields.children, (row) => {
      const [label, text] = row.querySelectorAll("input");
      return { label: label.value, text: text.value };
    });
    if (fileInput.files[0]) payload.photoData = await fileBase64(fileInput.files[0]);
    const result = await action("nominee.save", payload, byId("form-error"));
    if (result) {
      const saved = state.nominees.find(({ id }) => id === result.savedId);
      if (saved && nominationSelect.value !== saved.category) {
        nominationSelect.value = saved.category;
        plannedPage = 1;
        drawNominees();
      }
      nomineeSelect.value = result.savedId;
      dialog.close();
    }
  } catch (error) {
    message(byId("form-error"), error.message);
  } finally {
    setEditorBusy(false);
  }
});

byId("delete-nominee").addEventListener("click", async () => {
  if (editorBusy || !confirm("Удалить карточку участника?")) return;
  setEditorBusy(true);
  try {
    if (await action("nominee.delete", { id: editingId }, byId("form-error"))) dialog.close();
  } finally {
    setEditorBusy(false);
  }
});
