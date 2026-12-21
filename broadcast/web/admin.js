"use strict";

const byId = (id) => document.getElementById(id);
const audioInput = byId("audio-input");
const refreshDevices = byId("refresh-devices");
const capture = byId("capture");
const captionVariants = [...byId("caption-variants").querySelectorAll("[data-caption-variant]")];
const captionSources = [...byId("caption-sources").querySelectorAll("[data-caption-source]")];
const captionModelPath = byId("caption-model-path");
const captionModelError = byId("caption-model-error");
const nominationSelect = byId("nomination-select");
const nomineeSelect = byId("nominee-select");
const dialog = byId("nominee-dialog");
const form = byId("nominee-form");
const fileInput = byId("nominee-photo");
const importDialog = byId("nominee-import-dialog");
const importForm = byId("nominee-import-form");
const workbookInput = byId("nominee-workbook");
const photoArchive = byId("nominee-photo-archive");
const photoFolder = byId("nominee-photo-folder");
const importStatus = byId("nominee-import-status");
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
const testLabels = {
  idle: "Тестовый поток остановлен",
  starting: "Запускаем тестовый поток…",
  listening: "Идёт тестовый поток",
  stopping: "Останавливаем поток…",
  error: "Ошибка тестового потока",
};

let state;
let connected = false;
let pending = false;
let deviceBusy = false;
let modelBusy = false;
let deviceError = "";
let editorBusy = false;
let importBusy = false;
let editingId = null;
let savedPhoto = "";
let draftPhoto = "";
let removePhoto = false;
let catalogSignature = "";
let nomineeOptionsSignature = "";
let nominations = new Map();
let blockOrder = [];
let selectedBlock = "";
let selectedPage = 1;
let previewSignature = "";
let audioSignature = "";
let lastModelPath;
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
  const { visible, status, sequence, text, partial, variant, source, stream } = state.caption;
  const key = JSON.stringify([visible, status, sequence, text, partial, variant, source, stream,
    state.nomination, state.digits, state.round]);
  if (key !== previewSignature) {
    previewSignature = key;
    for (const frame of previews) publishPreview(frame);
  }
}

function selectedNominee() {
  return state?.nominees.find((nominee) => nominee.id === nomineeSelect.value);
}

function nomineeName({ firstName, lastName }) {
  return [firstName, lastName].filter(Boolean).join(" ");
}

function nomineeBlock(nominee) {
  return nominee.block || nominee.category;
}

function updateNominations() {
  const nominees = state?.nominees ?? [];
  const signature = JSON.stringify(nominees.map(nominee => [nominee.id, nomineeName(nominee), nominee.category, nomineeBlock(nominee)]));
  if (catalogSignature === signature) return;
  catalogSignature = signature;
  nominations = new Map();
  for (const nominee of nominees) {
    const block = nomineeBlock(nominee);
    if (!nominations.has(block)) nominations.set(block, []);
    nominations.get(block).push(nominee);
  }
  blockOrder = [...nominations.keys()];
  const placeholder = new Option(blockOrder.length ? "Выберите блок" : "Блоков пока нет", "");
  placeholder.disabled = true;
  nominationSelect.replaceChildren(placeholder, ...blockOrder.map(name => new Option(name, name)));
  const categories = [...new Set(nominees.map(({ category }) => category))];
  byId("nomination-blocks").replaceChildren(...blockOrder.map(name => new Option(name, name)));
  byId("nomination-categories").replaceChildren(...categories.map(name => new Option(name, name)));
}

function nominationControls() {
  const live = state?.nomination;
  const block = live?.block && nominations.has(live.block) ? live.block : selectedBlock;
  const pageCount = state?.nominationBlocks[block] ?? 0;
  const page = pageCount ? Math.min(live?.block === block ? live.page : selectedPage, pageCount) : 0;
  return { block: pageCount ? block : "", live, pageCount, page };
}

function adjacentNomination({ block, page, pageCount }, offset) {
  const nextPage = page + offset;
  if (block && nextPage >= 1 && nextPage <= pageCount) return { block, page: nextPage };
  if (!block && offset < 0) return null;
  const nextBlock = blockOrder[blockOrder.indexOf(block) + offset];
  if (!nextBlock) return null;
  return { block: nextBlock, page: offset > 0 ? 1 : state.nominationBlocks[nextBlock] };
}

function blockDescription(block) {
  const numbered = /^(?:блок\s+)?(\d+)(?:[.,]0+)?$/i.exec(block);
  if (numbered) {
    const category = nominations.get(block)[0].category;
    const label = `Блок ${numbered[1].replace(/^0+(?=\d)/, "")}`;
    return category === block || category === label ? label : `${label} · ${category}`;
  }
  if (/^блок\s+\d+\b/i.test(block)) return block;
  return `Блок ${blockOrder.indexOf(block) + 1} · ${block}`;
}

function drawNominees() {
  updateNominations();
  const position = nominationControls();
  const { block, live, pageCount, page } = position;
  selectedBlock = block;
  selectedPage = page || 1;
  nominationSelect.value = block;
  const nominees = nominations.get(block) ?? [];
  const signature = JSON.stringify(nominees.map(nominee => [nominee.id, nomineeName(nominee)]));
  if (nomineeOptionsSignature !== signature) {
    const previous = nomineeSelect.value;
    const options = nominees.map(nominee => new Option(nomineeName(nominee), nominee.id));
    nomineeSelect.replaceChildren(...(options.length ? options : [new Option("Карточек пока нет", "")]));
    if (nominees.some(({ id }) => id === previous)) nomineeSelect.value = previous;
    nomineeOptionsSignature = signature;
  }
  const locked = !connected || pending;
  const marker = live?.pageCount > 1 ? ` · ${live.page} из ${live.pageCount}` : "";
  const status = byId("nominee-status");
  setText(status, live ? `В эфире · ${live.category}${marker}` : "В эфире · пусто");
  status.dataset.live = Boolean(live);
  byId("nomination-navigation").hidden = !blockOrder.length;
  setText(byId("nomination-page"), pageCount ? `Страница ${page} из ${pageCount}` : "Блок не выбран");
  for (const [direction, offset, pageLabel] of [["previous", -1, "Предыдущая страница"], ["next", 1, "Следующая страница"]]) {
    const button = byId(`nomination-${direction}`);
    const target = adjacentNomination(position, offset);
    const blockLabel = !block ? "Показать первый блок" : offset < 0 ? "Предыдущий блок" : "Следующий блок";
    const label = target && target.block !== block ? `${blockLabel} · ${blockDescription(target.block)}` : pageLabel;
    button.disabled = !connected;
    button.setAttribute("aria-disabled", String(locked || !target));
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  const nextBlock = blockOrder[blockOrder.indexOf(block) + 1];
  byId("nomination-up-next").hidden = !blockOrder.length;
  setText(byId("nomination-up-next-label"), block ? "Следующий блок" : "Первый блок");
  setText(byId("nomination-up-next-name"), nextBlock ? blockDescription(nextBlock) : "Нет следующего блока");
  byId("edit-nominee").hidden = !nominees.length;
  byId("edit-nominee").disabled = locked || !nominees.length;
  byId("show-nominee").disabled = locked || Boolean(live) || !blockOrder.length;
  byId("hide-nominee").disabled = locked || !live;
  byId("add-nominee").disabled = locked;
  byId("import-nominees").disabled = locked;
  nominationSelect.disabled = locked || !nominations.size;
  nomineeSelect.disabled = locked || !nominees.length;
}

function turnNominationPage(offset) {
  if (!connected || pending) return;
  const target = adjacentNomination(nominationControls(), offset);
  if (target) action("nominee.show", target);
}

function drawAudio() {
  const caption = state?.caption;
  const status = caption?.status ?? "idle";
  const source = caption?.source ?? "audio";
  const testing = source === "test";
  const active = status === "listening" || status === "starting";
  const locked = active || status === "stopping";
  if (!testing && locked && [...audioInput.options].some(({ value }) => value === caption.device)) {
    audioInput.value = caption.device;
  }
  capture.disabled = !connected || pending || status === "stopping" ||
    (!active && !testing && (!audioInput.value || deviceBusy || modelBusy));
  setText(capture, active || status === "stopping" ? "Остановить" : "Запустить");
  capture.classList.toggle("primary", !active && status !== "stopping");
  capture.classList.toggle("secondary", active || status === "stopping");
  audioInput.disabled = !connected || deviceBusy || locked || !audioInput.value;
  refreshDevices.disabled = !connected || deviceBusy || locked;
  byId("caption-device").hidden = testing;
  const meter = byId("audio-level");
  meter.hidden = testing;
  meter.value = caption?.level ?? 0;
  for (const button of captionSources) {
    button.disabled = !connected || pending || status === "stopping";
    button.setAttribute("aria-pressed", String(button.dataset.captionSource === source));
  }
  const toggle = byId("toggle-caption");
  toggle.disabled = !connected || pending;
  setText(toggle, caption?.visible === false ? "Показать строку" : "Скрыть строку");
  const variant = String(caption?.variant ?? 2);
  for (const button of captionVariants) {
    button.disabled = !connected;
    button.setAttribute("aria-disabled", String(!connected || pending));
    button.setAttribute("aria-pressed", String(button.dataset.captionVariant === variant));
  }
  const error = (testing ? "" : deviceError) || caption?.error;
  const loadingModel = !testing && status === "starting" && state?.captionModel?.active === "loading";
  const key = JSON.stringify([source, status, error, loadingModel]);
  if (audioSignature !== key) {
    audioSignature = key;
    const label = byId("capture-status");
    const labels = testing ? testLabels : captureLabels;
    setText(label, loadingModel ? "Загружаем полную модель…" : labels[status] ?? labels.idle);
    label.dataset.live = status === "listening";
    label.dataset.error = status === "error";
    message(byId("audio-error"), error);
  }
}

function drawCaptionModel() {
  const { path = "", active, warning } = state?.captionModel ?? {};
  if (lastModelPath !== path) {
    lastModelPath = path;
    captionModelPath.value = path;
    message(captionModelError);
  }
  const labels = {
    full: "Модель · Полная",
    selected: "Полная модель выбрана",
    loading: "Загружаем полную модель…",
    light: "Модель · Встроенная лёгкая",
  };
  setText(byId("caption-model-status"), modelBusy ? "Проверяем папку модели…" : labels[active] ?? labels.light);
  message(byId("caption-model-warning"), warning);
  const status = state?.caption.status;
  const locked = status === "stopping" || (state?.caption.source === "audio" &&
    (status === "starting" || status === "listening"));
  byId("caption-model-locked").hidden = !locked;
  captionModelPath.disabled = !connected || pending || locked || modelBusy;
  byId("caption-model-connect").disabled = captionModelPath.disabled;
  byId("caption-model-light").disabled = captionModelPath.disabled || !path;
}

const digitBackgroundLevel = byId("digit-background-level");
const digitBackgroundToggle = byId("digit-background-toggle");
const digitBackgroundError = byId("digit-background-error");
let savedBackgroundLevel;

function showBackgroundLevel() {
  const value = Number(digitBackgroundLevel.value);
  const label = value === Number(digitBackgroundLevel.min) ? "−∞ дБ" : `${String(value).replace("-", "−")} дБ`;
  setText(byId("digit-background-value"), label);
  digitBackgroundLevel.setAttribute("aria-valuetext", label);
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

  const background = state?.digitBackground;
  if (background && background.levelDb !== savedBackgroundLevel) {
    savedBackgroundLevel = background.levelDb;
    digitBackgroundLevel.value = savedBackgroundLevel ?? digitBackgroundLevel.min;
    showBackgroundLevel();
  }
  digitBackgroundLevel.disabled = digitBackgroundToggle.disabled = !connected || pending || !background;
  setText(digitBackgroundToggle, background?.enabled ? "Выключить фон" : "Включить фон");
}

function render() {
  drawAudio();
  drawCaptionModel();
  drawNominees();
  drawDigits();
}

function receive(next, newConnection = false) {
  if (!newConnection && state && next.version < state.version) return;
  state = next;
  render();
  updatePreview();
}

async function request(url, body, signal) {
  const options = body ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  } : { signal };
  return readResponse(await fetch(url, options));
}

async function readResponse(response) {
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

function openEditor(nominee) {
  editingId = nominee?.id ?? null;
  savedPhoto = nominee?.photo ?? "";
  releasePhoto();
  removePhoto = false;
  form.reset();
  for (const field of ["firstName", "lastName", "category", "role"]) {
    form.elements.namedItem(field).value = nominee?.[field] ?? "";
  }
  form.elements.namedItem("block").value = nominee ? nomineeBlock(nominee) : nominationSelect.value;
  if (!nominee) form.elements.namedItem("category").value = selectedNominee()?.category ?? nominationSelect.value;
  byId("dialog-title").textContent = nominee ? "Редактировать карточку" : "Новая карточка";
  byId("delete-nominee").hidden = !nominee;
  message(byId("form-error"));
  displayPhoto();
  dialog.showModal();
  form.elements.namedItem("firstName").focus();
}

function fileBase64(file, label = "фото") {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",", 2)[1]);
    reader.onerror = () => reject(new Error(`Не удалось прочитать ${label}.`));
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
async function saveCaptionModel(path) {
  if (modelBusy || !connected) return;
  modelBusy = true;
  message(captionModelError);
  render();
  try {
    const result = await request("/api/action", { action: "caption.model", path }, AbortSignal.timeout(12000));
    receive(result.state);
    captionModelPath.value = state.captionModel.path;
  } catch (error) {
    const reason = error.name === "TimeoutError" ? "Папка модели не ответила вовремя. Проверьте путь." : error.message;
    message(captionModelError, error instanceof TypeError ? "Сервер не ответил. Проверьте подключение." : reason);
  } finally {
    modelBusy = false;
    render();
  }
}
byId("caption-model-form").addEventListener("submit", event => {
  event.preventDefault();
  const path = captionModelPath.value.trim();
  if (!path) {
    message(captionModelError, "Укажите путь к распакованной папке модели.");
    return;
  }
  saveCaptionModel(path);
});
byId("caption-model-light").addEventListener("click", () => saveCaptionModel(""));
for (const button of captionSources) {
  const source = button.dataset.captionSource;
  button.addEventListener("click", () => {
    if (connected && state.caption.source !== source) action("caption.source", { source, device: audioInput.value });
  });
}
for (const button of captionVariants) {
  const variant = Number(button.dataset.captionVariant);
  button.addEventListener("click", () => {
    if (connected && state.caption.variant !== variant) action("caption.variant", { variant });
  });
}
nominationSelect.addEventListener("change", () => {
  const block = nominationSelect.value;
  if (block) action("nominee.show", { block, page: 1 });
});
byId("add-nominee").addEventListener("click", () => openEditor());
byId("edit-nominee").addEventListener("click", () => openEditor(selectedNominee()));
byId("nomination-previous").addEventListener("click", () => turnNominationPage(-1));
byId("nomination-next").addEventListener("click", () => turnNominationPage(1));
byId("show-nominee").addEventListener("click", () => {
  const { block, page } = nominationControls();
  action("nominee.show", { block: block || blockOrder[0], page: page || 1 });
});
byId("hide-nominee").addEventListener("click", () => action("nominee.hide"));
for (const button of digitButtons) {
  button.addEventListener("click", () => action("digit.add", { digit: Number(button.dataset.digit) }));
}
byId("clear-digits").addEventListener("click", () => action("digit.clear"));
digitBackgroundLevel.addEventListener("input", showBackgroundLevel);
digitBackgroundLevel.addEventListener("change", async () => {
  const hadFocus = document.activeElement === digitBackgroundLevel;
  const value = Number(digitBackgroundLevel.value);
  const levelDb = value === Number(digitBackgroundLevel.min) ? null : value;
  await action("digit.background.level", { levelDb }, digitBackgroundError);
  digitBackgroundLevel.value = savedBackgroundLevel ?? digitBackgroundLevel.min;
  showBackgroundLevel();
  if (hadFocus && document.activeElement === document.body && !digitBackgroundLevel.disabled) {
    digitBackgroundLevel.focus({ preventScroll: true });
  }
});
digitBackgroundToggle.addEventListener("click", () => {
  action("digit.background.enabled", { enabled: !state.digitBackground.enabled }, digitBackgroundError);
});
byId("close-dialog").addEventListener("click", () => dialog.close());
byId("cancel-dialog").addEventListener("click", () => dialog.close());
dialog.addEventListener("cancel", (event) => {
  if (editorBusy) event.preventDefault();
});
dialog.addEventListener("close", releasePhoto);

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
    if (fileInput.files[0]) payload.photoData = await fileBase64(fileInput.files[0]);
    const result = await action("nominee.save", payload, byId("form-error"));
    if (result) {
      const saved = state.nominees.find(({ id }) => id === result.savedId);
      if (saved && !state.nomination && selectedBlock !== nomineeBlock(saved)) {
        selectedBlock = nomineeBlock(saved);
        selectedPage = 1;
        drawNominees();
      }
      if (saved && selectedBlock === nomineeBlock(saved)) nomineeSelect.value = result.savedId;
      dialog.close();
    }
  } catch (error) {
    message(byId("form-error"), error.message);
  } finally {
    setEditorBusy(false);
  }
});

function drawImportForm() {
  const hasWorkbook = workbookInput.files.length > 0;
  const hasPhotos = photoArchive.files.length > 0 || photoFolder.files.length > 0;
  workbookInput.disabled = importBusy;
  photoArchive.disabled = importBusy;
  photoFolder.disabled = importBusy;
  byId("close-nominee-import").disabled = importBusy;
  byId("import-nominee-workbook").disabled = importBusy || !hasWorkbook;
  byId("import-nominee-photos").disabled = importBusy || !hasPhotos;
  byId("run-nominee-import").disabled = importBusy || !hasWorkbook || !hasPhotos;
}

function showImportStatus(text, error = false) {
  importStatus.dataset.error = error;
  message(importStatus, text);
}

byId("import-nominees").addEventListener("click", () => {
  importForm.reset();
  showImportStatus("");
  drawImportForm();
  importDialog.showModal();
});
byId("close-nominee-import").addEventListener("click", () => importDialog.close());
importDialog.addEventListener("cancel", event => {
  if (importBusy) event.preventDefault();
});
importForm.addEventListener("change", ({ target }) => {
  if (target === photoArchive && photoArchive.files.length) photoFolder.value = "";
  if (target === photoFolder && photoFolder.files.length) photoArchive.value = "";
  showImportStatus("");
  drawImportForm();
});
importForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (importBusy) return;
  const mode = event.submitter?.value ?? "both";
  const useWorkbook = mode !== "photos";
  const usePhotos = mode !== "workbook";
  const workbook = useWorkbook ? workbookInput.files[0] : null;
  const archive = usePhotos ? photoArchive.files[0] : null;
  const folderFiles = usePhotos && !archive ? [...photoFolder.files] : [];
  const images = folderFiles.filter(file =>
    /^[^/]+\/[^/]+\/[^/]+\.(?:jpe?g|png|webp)$/i.test(file.webkitRelativePath));
  if (useWorkbook && (!workbook || !/\.xlsx$/i.test(workbook.name) || !workbook.size || workbook.size > 5 * 1024 * 1024)) {
    showImportStatus("Выберите Excel-файл .xlsx размером до 5 МБ.", true);
    return;
  }
  if (archive && (!archive.size || archive.size >= 1024 * 1024 * 1024)) {
    showImportStatus("Выберите ZIP с фотографиями размером до 1 ГБ.", true);
    return;
  }
  if (usePhotos && !images.length && !archive) {
    showImportStatus("Выберите ZIP с фото или папку «ФОТО» с вложенными папками блоков.", true);
    return;
  }
  const describe = ({ webkitRelativePath, size }) => ({ path: webkitRelativePath, size });
  importBusy = true;
  drawImportForm();
  try {
    let photos = images;
    if (mode === "both" && !archive) {
      showImportStatus("Проверяем Excel и имена фотографий…");
      const plan = await request("/api/action", {
        action: "nominee.import.plan",
        workbook: await fileBase64(workbook, "таблицу Excel"),
        photos: images.map(describe),
      });
      photos = plan.matches.map(index => images[index]);
    }
    const manifest = new TextEncoder().encode(JSON.stringify({
      workbookSize: workbook?.size ?? 0, archiveSize: archive?.size ?? 0, photos: photos.map(describe),
    }));
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, manifest.length);
    showImportStatus(archive ? "Загружаем ZIP с фотографиями…" :
      usePhotos ? `Загружаем фотографии · ${photos.length}` : "Импортируем таблицу…");
    const body = new Blob([length, manifest, ...(workbook ? [workbook] : []), ...(archive ? [archive] : photos)],
      { type: "application/octet-stream" });
    const response = await readResponse(await fetch("/api/nominees/import", { method: "POST", body }));
    receive(response.state);
    if (useWorkbook) workbookInput.value = "";
    if (usePhotos) {
      photoArchive.value = "";
      photoFolder.value = "";
    }
    if (mode === "photos") {
      showImportStatus(`Загружено фото · ${response.uploadedPhotos}\nПривязано к карточкам · ${response.linkedPhotos}\nОжидают карточек · ${response.pendingPhotos}`);
    } else if (mode === "workbook") {
      showImportStatus(`Обработано карточек · ${response.imported}\nБез фото · ${response.missingPhotos}`);
    } else if (archive) {
      showImportStatus(`Обработано карточек · ${response.imported}\nПривязано фото · ${response.linkedPhotos}\nБез фото · ${response.missingPhotos}`);
    } else {
      showImportStatus(`Импорт завершён. Карточек обработано: ${response.imported}.`);
    }
  } catch (error) {
    showImportStatus(error instanceof TypeError ? "Сервер не ответил. Повторите импорт." : error.message, true);
  } finally {
    importBusy = false;
    drawImportForm();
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
